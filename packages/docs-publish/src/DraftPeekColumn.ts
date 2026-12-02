import { Html } from '@effect/ui/html';
import { Schema } from 'effect';
import { DocPeekPanel, DocPeekPanelProps } from '../../docs-viewer/src/peek/DocPeekPanel';
import { DraftEditorHostEvents, peekEvents } from './DraftEditorHost';

/**
 * The draft editor's side peek as a page column, in the host's own element
 * (`peekContainer`). The wrapper carries the editor's scope class, so the
 * editor's tokens reach the panel, and fills the element's height.
 */
export const DraftPeekColumn = Html.component({
  name: 'DraftPeekColumn',
  props: DocPeekPanelProps,
  model: Schema.Null,
  message: DraftEditorHostEvents,
  events: DraftEditorHostEvents,
}).make({
  init: () => null,
  update: ($, event) => $.emit(event),
  view: (h) => h.div.class('docs-draft-editor flex h-full').children(DocPeekPanel(h, { props: h.props, onEmit: peekEvents })),
});
