package io.github.bierdav.schmaeh.compose

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.intl.Locale
import io.github.bierdav.schmaeh.SchmaehClient
import io.github.bierdav.schmaeh.Translations
import org.jetbrains.compose.resources.PluralStringResource
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.pluralStringResource
import org.jetbrains.compose.resources.stringResource

/** The translations in effect, or `null` outside a [SchmaehProvider]. */
public val LocalSchmaeh: androidx.compose.runtime.ProvidableCompositionLocal<Translations?> =
    staticCompositionLocalOf { null }

/**
 * Provides [client]'s translations to [content] and keeps the client's locale in sync with
 * [locale] (the Compose locale by default). Recomposes when a new bundle arrives.
 */
@Composable
public fun SchmaehProvider(
    client: SchmaehClient,
    locale: String = Locale.current.toLanguageTag(),
    content: @Composable () -> Unit,
) {
    LaunchedEffect(client, locale) { client.setLocale(locale) }
    val translations by client.translations.collectAsState()
    CompositionLocalProvider(LocalSchmaeh provides translations, content = content)
}

/** Positional Android-style arguments become `arg1`, `arg2`, … (see the Gradle plugin). */
internal fun positional(args: Array<out Any>): Map<String, Any?> =
    args.withIndex().associate { (index, value) -> "arg${index + 1}" to value }

/**
 * The Schmäh translation of [resource] for the current locale, falling back to the compiled
 * Compose resource when there is none.
 */
@Composable
public fun schmaehString(resource: StringResource, vararg args: Any): String {
    val translations = LocalSchmaeh.current
    if (translations != null && translations.lookup(resource.key) != null) {
        return translations.text(resource.key, positional(args))
    }
    return stringResource(resource, *args)
}

/** Like [schmaehString] for `<plurals>`; [quantity] selects the plural form. */
@Composable
public fun schmaehPluralString(resource: PluralStringResource, quantity: Int, vararg args: Any): String {
    val translations = LocalSchmaeh.current
    if (translations != null && translations.lookup(resource.key) != null) {
        return translations.text(resource.key, positional(args) + ("quantity" to quantity))
    }
    return pluralStringResource(resource, quantity, *args)
}
