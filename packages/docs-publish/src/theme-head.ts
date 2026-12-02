import { readRepoThemeChain } from './theme-source' with { type: 'macro' };
import { compileThemeCss, readThemeDefinition, resolveThemeChain, type ThemeDefinition } from '../../docs-workbench/web/src/theme/theme-folders';
import { DEFAULT_STYLE_RAIL_SETTINGS, normalizeSettings, styleRailStaticHead } from '../../docs-workbench/web/src/shared/style-rail-settings';
import { Data, Effect, Schema } from "effect"

export const DocsThemeHead = Schema.Struct({
  /** Attributes for the host page's <html> element, e.g. `data-code-panels="dark"`. */
  htmlAttributes: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.String))),
  /** CSS for one <style> element in <head>, after docs.css. */
  css: Schema.mutableKey(Schema.String)
})
export type DocsThemeHead = typeof DocsThemeHead.Type

// Inlined at build time from themes/default (theme.json + components/*.json).
const DEFAULT_THEME_CHAIN = readRepoThemeChain('default');

/** A theme folder as data: theme.json as `manifest`, components/<name>.json keyed by name. */
export const DocsThemeInput = Schema.Struct({
  id: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  manifest: Schema.mutableKey(Schema.Unknown),
  components: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))))
})
export type DocsThemeInput = typeof DocsThemeInput.Type

/**
 * A theme as a static page head: what the Docs workbench applies at runtime
 * (applyStyleRailVars + the compiled theme layer), so a published page
 * renders like the workbench read view. Pair it with docs.css. With no
 * argument it is the repo Default theme (`themes/default`); pass a theme
 * folder's data (for example the machine's Global theme, copied into the
 * host repo) to publish that theme instead. A `base` the input names
 * resolves against the bundled repo themes. The dark page follows
 * `data-theme="dark"` or `.dark` on an ancestor; the host owns that switch.
 */
export function docsThemeHead(input?: DocsThemeInput): DocsThemeHead {
  return Effect.runSync(docsThemeHeadEffect(input));
}

/** The theme input names no theme folder: theme.json is missing or invalid. */
export class DocsThemeInputError extends Data.TaggedError('DocsThemeInputError')<{ readonly message: string }> {}

/** `docsThemeHead` as an Effect that fails with `DocsThemeInputError`. */
export function docsThemeHeadEffect(input?: DocsThemeInput): Effect.Effect<DocsThemeHead, DocsThemeInputError> {
  return Effect.suspend(() => {
    const definitions = new Map<string, ThemeDefinition>();
    for (const {id, raw} of DEFAULT_THEME_CHAIN) {
      const definition = readThemeDefinition(id, raw, 'repo');
      if (definition) definitions.set(id, definition);
    }
    let selected = definitions.get('default')!;
    if (input) {
      const id = input.id ?? 'host';
      const definition = readThemeDefinition(id, {manifest: input.manifest, components: input.components ?? {}}, 'repo');
      if (!definition) {
        return Effect.fail(new DocsThemeInputError({message: 'docsThemeHead: the theme input is not a theme folder (theme.json missing or invalid)'}));
      }
      selected = definition;
    }
    const theme = resolveThemeChain(selected, id => definitions.get(id));
    const settings = normalizeSettings(theme.manifest.railDefaults, DEFAULT_STYLE_RAIL_SETTINGS);
    const rail = styleRailStaticHead(settings);
    return Effect.succeed({htmlAttributes: rail.htmlAttributes, css: [compileThemeCss(theme), rail.css].filter(Boolean).join('\n')});
  });
}
