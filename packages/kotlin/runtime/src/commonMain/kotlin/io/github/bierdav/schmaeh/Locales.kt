package io.github.bierdav.schmaeh

private val asciiAlnum = Regex("^[A-Za-z0-9]+$")
private val privateSubtag = Regex("^[A-Za-z0-9]{1,8}$")

/** RFC 4647 lookup chain, least specific first, e.g. `de-AT` → `[de, de-AT]` (mirrors the JS client). */
public fun localeChain(tag: String): List<String> {
    val parts = tag.trim().replace('_', '-').split('-').filter { it.isNotEmpty() }
    if (parts.isEmpty()) return emptyList()
    val privateAt = parts.indexOfFirst { it.equals("x", ignoreCase = true) }
    val main = if (privateAt >= 0) parts.subList(0, privateAt) else parts
    val base = ArrayList<String>()
    for ((index, part) in main.withIndex()) {
        if (!asciiAlnum.matches(part)) return emptyList()
        if (index > 0 && part.length == 1) break // extension singleton (-u-, -t-, …) ends the base name
        base += when {
            index == 0 -> part.lowercase()
            part.length == 4 && part.all { it in 'A'..'Z' || it in 'a'..'z' } ->
                part.lowercase().replaceFirstChar { it.uppercase() }
            part.length == 2 && part.all { it in 'A'..'Z' || it in 'a'..'z' } -> part.uppercase()
            part.length == 3 && part.all { it in '0'..'9' } -> part
            else -> part.lowercase()
        }
    }
    if (base.isEmpty()) return emptyList()
    val chain = (1..base.size).map { base.subList(0, it).joinToString("-") }.toMutableList()
    if (privateAt >= 0 && privateAt < parts.size - 1) {
        val tail = parts.subList(privateAt + 1, parts.size)
        if (tail.all { privateSubtag.matches(it) }) {
            chain += (base + "x" + tail.map { it.lowercase() }).joinToString("-")
        }
    }
    return chain.distinct()
}
