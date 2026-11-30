import {Fragment, useLayoutEffect, useRef} from 'react';
import {appendDescription, descriptionMarks, readDescription, sliceDescription} from '../shared/description-formatting';
import type {DescriptionMark, DescriptionRun, FormattedDescription} from '../shared/description-formatting';
import {RichTextToolbar} from './gestion/components/RichText';
import {recordProvenanceRange} from './record-provenance';

const markTags = {bold: 'strong', italic: 'em', underline: 'u', highlight: 'mark'} as const;
const highlightColor = 'rgb(255, 241, 168)';

function descriptionLines(description: FormattedDescription) {
 let offset = 0;
 let firstRun = 0;
 return description.text.split('\n').map(line => {
  const bullet = /^\s*•[ \t]+/.exec(line);
  const start = offset + (bullet?.[0].length ?? 0);
  const end = offset + line.length;
  const parts: {text: string; marks: DescriptionMark[]}[] = [];
  let cursor = start;
  while (description.formatting[firstRun]?.end <= start) firstRun++;
  for (let i = firstRun; description.formatting[i]?.start < end; i++) {
   const run = description.formatting[i];
   if (run.start > cursor) parts.push({text: description.text.slice(cursor, run.start), marks: []});
   const stop = Math.min(run.end, end);
   parts.push({text: description.text.slice(Math.max(cursor, run.start), stop), marks: run.marks});
   cursor = stop;
  }
  if (cursor < end) parts.push({text: description.text.slice(cursor, end), marks: []});
  offset = end + 1;
  return {bullet: !!bullet, parts};
 });
}

export function TaskDescriptionText({description}: {description: FormattedDescription}) {
 const source = recordProvenanceRange(description.text);
 const visible = source ? sliceDescription(description, 0, source.start) : {...description};
 if (source) {
  const after = sliceDescription(description, source.end);
  const offset = visible.text.length;
  visible.text += after.text;
  visible.formatting.push(...after.formatting.map(run => ({...run, start: offset + run.start, end: offset + run.end})));
 }
 const trimmed = sliceDescription(visible, visible.text.length - visible.text.trimStart().length, visible.text.trimEnd().length);
 if (!trimmed.text) return null;
 const lines = descriptionLines(trimmed);
 return <p className="detail-description task-detail-description"><span className="du-rich-text">
  {lines.map(({bullet, parts}, index) => <span key={index} className={bullet?'rich-text-line rich-text-bullet':'rich-text-line'}>
   {bullet && <span className="rich-text-bullet-marker" aria-hidden="true">•</span>}
   {parts.map(({text, marks}, part) => <Fragment key={part}>
    {marks.reduceRight<React.ReactNode>((child, mark) => {
     const Tag = markTags[mark];
     return <Tag>{child}</Tag>;
    }, text)}
   </Fragment>)}
   {!bullet && index < lines.length - 1 && <br/>}
  </span>)}
 </span></p>;
}

function loadEditor(editor: HTMLDivElement, value: FormattedDescription) {
 const doc = editor.ownerDocument;
 const fragment = doc.createDocumentFragment();
 let list: HTMLUListElement | null = null;
 for (const {bullet, parts} of descriptionLines(value)) {
  const line = doc.createElement(bullet?'li':'div');
  for (const {text, marks} of parts) {
   let node: Node = doc.createTextNode(text);
   for (const mark of marks.slice().reverse()) {
    const styled = doc.createElement(mark === 'highlight' ? 'span' : markTags[mark]);
    if (mark === 'highlight') styled.style.backgroundColor = highlightColor;
    styled.append(node);
    node = styled;
   }
   line.append(node);
  }
  if (!parts.length) line.append(doc.createElement('br'));
  if (!bullet) {
   list = null;
   fragment.append(line);
  } else {
   if (!list) {
    list = doc.createElement('ul');
    fragment.append(list);
   }
   list.append(line);
  }
 }
 editor.replaceChildren(fragment);
}

function elementMarks(element: HTMLElement, inherited: DescriptionMark[]) {
 const style = element.style;
 const tag = element.tagName;
 const detected = {
  bold: style.fontWeight ? style.fontWeight === 'bold' || Number(style.fontWeight) >= 600 : tag === 'B' || tag === 'STRONG' || inherited.includes('bold'),
  italic: style.fontStyle ? style.fontStyle === 'italic' || style.fontStyle === 'oblique' : tag === 'I' || tag === 'EM' || inherited.includes('italic'),
  underline: style.textDecorationLine ? style.textDecorationLine.includes('underline') : tag === 'U' || inherited.includes('underline'),
  highlight: style.backgroundColor ? style.backgroundColor !== 'transparent' && style.backgroundColor !== 'rgba(0, 0, 0, 0)' : tag === 'MARK' || inherited.includes('highlight')
 };
 return descriptionMarks.filter(mark => detected[mark]);
}

function readEditor(editor: HTMLDivElement) {
 const value: FormattedDescription = {text: '', formatting: []};
 const blockTags = new Set(['DIV', 'P', 'UL', 'OL', 'LI']);
 function readLines(parent: HTMLElement, marks: DescriptionMark[], bullet: boolean) {
  const lines: {bullet: boolean; content: FormattedDescription}[] = [];
  let content: FormattedDescription = {text: '', formatting: []};
  let lineBreak = false;
  function finishLine() {
   lines.push({bullet, content});
   content = {text: '', formatting: []};
   lineBreak = false;
  }
  function visit(container: HTMLElement, currentMarks: DescriptionMark[]) {
   for (const node of container.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
     appendDescription(content, (node.textContent ?? '').replace(/\u00a0/g, ' '), currentMarks);
    } else if (node instanceof HTMLElement) {
     if (node.tagName === 'BR') {
      if (node.nextSibling) {
       finishLine();
       lineBreak = true;
      }
     } else {
      const nextMarks = elementMarks(node, currentMarks);
      if (blockTags.has(node.tagName)) {
       if (content.text || lineBreak) finishLine();
       lines.push(...readLines(node, nextMarks, bullet || node.tagName === 'LI'));
      } else visit(node, nextMarks);
     }
    }
   }
  }
  visit(parent, marks);
  if (content.text || lineBreak || !lines.length) finishLine();
  return lines;
 }
 readLines(editor, [], false).forEach(({bullet, content}, index) => {
  if (index) appendDescription(value, '\n');
  if (bullet) appendDescription(value, '• ');
  const offset = value.text.length;
  value.text += content.text;
  for (const run of content.formatting) value.formatting.push({...run, start: offset + run.start, end: offset + run.end});
 });
 return value;
}

export function TaskDescriptionEditor({id, label, descriptionId, text, formatting, disabled, onChange}: {
 id: string;
 label: string;
 descriptionId?: string;
 text: string;
 formatting?: DescriptionRun[];
 disabled: boolean;
 onChange: (description: FormattedDescription) => void;
}) {
 const editor = useRef<HTMLDivElement>(null);
 const written = useRef<{text: string; formatting?: DescriptionRun[]}>(null);

 useLayoutEffect(() => {
  if (!editor.current || written.current?.text === text && written.current.formatting === formatting) return;
  loadEditor(editor.current, readDescription(text, formatting));
  written.current = {text, formatting};
 }, [text, formatting]);

 function publish() {
  if (!editor.current) return;
  const value = readEditor(editor.current);
  if (value.text === written.current?.text && JSON.stringify(value.formatting) === JSON.stringify(written.current.formatting ?? [])) return;
  written.current = value;
  onChange(value);
 }

 function run(command: string, argument?: string) {
  const root = editor.current;
  if (!root || disabled) return;
  const doc = root.ownerDocument;
  if (doc.activeElement !== root) {
   const selection = doc.getSelection();
   const range = selection?.rangeCount && root.contains(selection.getRangeAt(0).commonAncestorContainer) ? selection.getRangeAt(0).cloneRange() : undefined;
   root.focus({preventScroll: true});
   if (selection && range) {
    selection.removeAllRanges();
    selection.addRange(range);
   }
  }
  doc.execCommand(command, false, argument);
 }

 function mark(kind: DescriptionMark) {
  if (kind !== 'highlight') run(kind);
  else {
   const current = editor.current?.ownerDocument.queryCommandValue('hiliteColor');
   run('hiliteColor', current === highlightColor ? 'transparent' : highlightColor);
  }
 }

 return <div className="rich-text-editor du-rich-text-editor">
  <RichTextToolbar label={label} onMark={mark} onList={()=>run('insertUnorderedList')} onArrow={()=>run('insertText', '→')}/>
  <div ref={editor} id={id} className="task-description-editor du-rich-text" role="textbox" aria-label={label}
   aria-multiline="true" aria-describedby={descriptionId} aria-disabled={disabled||undefined} contentEditable={!disabled}
   onInput={publish}
   onPaste={event=>{event.preventDefault(); run('insertText', event.clipboardData.getData('text/plain'));}}
   onDrop={event=>event.preventDefault()}
   onKeyDown={event=>{
    if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey) return;
    const shortcuts = {b: 'bold', i: 'italic', u: 'underline'} as const;
    const kind = shortcuts[event.key.toLowerCase() as keyof typeof shortcuts];
    if (!kind) return;
    event.preventDefault();
    mark(kind);
   }}/>
 </div>;
}
