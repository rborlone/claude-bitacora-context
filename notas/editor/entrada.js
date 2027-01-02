// Lo que la app usa de CodeMirror y markdown-it. Después de cambiarlo: npm run build.
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, drawSelection, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, completionKeymap, startCompletion } from '@codemirror/autocomplete';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';

export { default as MarkdownIt } from 'markdown-it';

const estilo = HighlightStyle.define([
  { tag: t.heading1, class: 'cm-t1' }, { tag: t.heading2, class: 'cm-t2' }, { tag: t.heading, class: 'cm-t3' },
  { tag: t.strong, class: 'cm-negrita' }, { tag: t.emphasis, class: 'cm-cursiva' }, { tag: t.strikethrough, class: 'cm-tachado' },
  { tag: t.monospace, class: 'cm-codigo' }, { tag: [t.link, t.url], class: 'cm-enlace' }, { tag: t.quote, class: 'cm-cita' },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], class: 'cm-marca' },
]);

const FRASES = {
  Find: 'Buscar', Replace: 'Reemplazar por', next: 'Siguiente', previous: 'Anterior', all: 'Elegir todas', 'match case': 'Mayúsculas', regexp: 'Expresión regular',
  'by word': 'Palabra completa', replace: 'Reemplazar', 'replace all': 'Reemplazar todas', close: 'Cerrar', 'current match': 'coincidencia actual', 'on line': 'en la línea',
  'replaced match on line $': 'Se reemplazó en la línea $', 'replaced $ matches': 'Se reemplazaron $',
};

function resaltar(regexp, clase) {
  const d = new MatchDecorator({ regexp, decoration: Decoration.mark({ class: clase }) });
  return ViewPlugin.define(v => ({ marcas: d.createDeco(v), update(u) { this.marcas = d.updateDeco(u, this.marcas); } }),
    { decorations: p => p.marcas });
}

// opciones: { alCambiar(), alSeguir(destinoCrudo), sugerencias() → [{ label, detail, apply }] }
export function crearEditor(padre, { alCambiar, alSeguir, sugerencias }) {
  const completar = ctx => {
    const m = ctx.matchBefore(/\[\[[^[\]|#\n]*/);
    if (!m) return null;
    return {
      from: m.from + 2,
      validFor: /^[^[\]|#\n]*$/,
      options: sugerencias().map(s => ({
        label: s.label, detail: s.detail,
        apply(view, _c, from, to) {
          const cerrado = view.state.sliceDoc(to, to + 2) === ']]';
          view.dispatch({
            changes: { from, to, insert: s.apply + (cerrado ? '' : ']]') },
            selection: { anchor: from + s.apply.length + 2 },
          });
        },
      })),
    };
  };
  const extensiones = [
    history(), drawSelection(), EditorView.lineWrapping, search({ top: true }), EditorState.phrases.of(FRASES), placeholder('Escribe aquí. Usa [[ para enlazar otra nota.'),
    markdown({ base: markdownLanguage }), syntaxHighlighting(estilo),
    resaltar(/!?\[\[[^[\]\n]+\]\]/g, 'cm-wiki'),
    resaltar(/(?<=^|\s)#(?=[^\s#]*[^\s#\d])[\p{L}\p{N}_/-]+/gu, 'cm-etiqueta'),
    autocompletion({ override: [completar], icons: false }),
    keymap.of([...completionKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    EditorView.contentAttributes.of({ 'aria-label': 'Texto de la nota', spellcheck: 'true' }),
    EditorView.updateListener.of(u => { if (u.docChanged) alCambiar(); }),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.metaKey || e.ctrlKey) || e.button) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        const linea = view.state.doc.lineAt(pos);
        for (const m of linea.text.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
          const ini = linea.from + m.index;
          if (pos >= ini && pos <= ini + m[0].length) { e.preventDefault(); alSeguir(m[1]); return true; }
        }
        return false;
      },
    }),
  ];
  const estado = doc => EditorState.create({ doc, extensions: extensiones });
  const view = new EditorView({ parent: padre, state: estado('') });
  return {
    cargar: texto => view.setState(estado(texto)), // no dispara alCambiar y parte con el historial de deshacer vacío
    texto: () => view.state.doc.toString(),
    enfocar: () => view.focus(),
    seleccion: () => { const { from, to } = view.state.selection.main; return { desde: from, hasta: to }; },
    // Reemplaza un tramo y elige otro, en un solo paso de deshacer.
    cambiar({ desde, hasta, texto, sel: [anchor, head] }) {
      view.dispatch({ changes: { from: desde, to: hasta, insert: texto }, selection: { anchor, head }, scrollIntoView: true, userEvent: 'input' });
      view.focus();
    },
    completar: () => startCompletion(view),
    buscar: () => openSearchPanel(view),
    remedir: () => view.requestMeasure(),
    irALinea(n) {
      const l = view.state.doc.line(Math.min(Math.max(n, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'start', yMargin: 24 }) });
    },
    desplazable: view.scrollDOM,
  };
}
