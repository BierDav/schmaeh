package io.github.bierdav.schmaeh

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

public enum class EntryKind(public val wire: String) { Text("text"), Template("template"), Icu("icu"), Local("local") }

public enum class ArgType(public val wire: String) { String("string"), Number("number") }

public data class IcuArg(val name: String, val type: ArgType)

public data class CatalogEntry(
    val kind: EntryKind,
    val source: String = "",
    val args: List<IcuArg> = emptyList(),
)

/** A v1 Schmäh catalog: the bundled source strings an app ships with. */
public class Catalog(public val sourceLocale: String, public val entries: Map<String, CatalogEntry>) {
    public fun toJson(): JsonObject = JsonObject(
        mapOf(
            "v" to JsonPrimitive(1),
            "sourceLocale" to JsonPrimitive(sourceLocale),
            "entries" to JsonObject(entries.mapValues { (_, entry) -> entryJson(entry) }),
        ),
    )

    /** Catalog digest: SHA-256 of the RFC 8785 canonical JSON, as the server computes it. */
    public val digest: String by lazy { digestOf(toJson()) }

    public companion object {
        public fun parse(json: String): Catalog {
            val root = Json.parseToJsonElement(json).jsonObject
            val version = root["v"]?.jsonPrimitive
            require(version != null && !version.isString && version.intOrNull == 1) { "Unsupported catalog version" }
            val sourceLocalePrimitive = root.getValue("sourceLocale").jsonPrimitive
            require(sourceLocalePrimitive.isString) { "Invalid sourceLocale" }
            val entries = root.getValue("entries").jsonObject.mapValues { (_, value) ->
                val entry = value.jsonObject
                val kindPrimitive = entry.getValue("kind").jsonPrimitive
                require(kindPrimitive.isString) { "Invalid entry kind" }
                val kind = EntryKind.entries.first { it.wire == kindPrimitive.content }
                val sourcePrimitive = entry["source"]?.jsonPrimitive
                require(sourcePrimitive == null || sourcePrimitive.isString) { "Invalid entry source" }
                CatalogEntry(
                    kind = kind,
                    source = sourcePrimitive?.content ?: "",
                    args = entry["args"]?.jsonArray?.map {
                        val arg = it.jsonObject
                        val namePrimitive = arg.getValue("name").jsonPrimitive
                        val typePrimitive = arg.getValue("type").jsonPrimitive
                        require(namePrimitive.isString && typePrimitive.isString) { "Invalid ICU argument" }
                        IcuArg(
                            namePrimitive.content,
                            ArgType.entries.first { type -> type.wire == typePrimitive.content },
                        )
                    } ?: emptyList(),
                )
            }
            return Catalog(sourceLocalePrimitive.content, entries)
        }

        private fun entryJson(entry: CatalogEntry): JsonObject {
            val fields = linkedMapOf<String, JsonElement>("kind" to JsonPrimitive(entry.kind.wire))
            if (entry.kind != EntryKind.Local) fields["source"] = JsonPrimitive(entry.source)
            if (entry.kind == EntryKind.Icu) fields["args"] = JsonArray(
                entry.args.map { JsonObject(mapOf("name" to JsonPrimitive(it.name), "type" to JsonPrimitive(it.type.wire))) },
            )
            return JsonObject(fields)
        }
    }
}
