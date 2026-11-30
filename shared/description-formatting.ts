export const descriptionMarks = ['bold', 'italic', 'underline', 'highlight'] as const;
export type DescriptionMark = typeof descriptionMarks[number];
export type DescriptionRun = {start: number; end: number; marks: DescriptionMark[]};
export type FormattedDescription = {text: string; formatting: DescriptionRun[]};

export function validDescriptionFormatting(value: unknown, length: number): value is DescriptionRun[] {
 if (!Array.isArray(value)) return false;
 let previousEnd = 0;
 for (const run of value) {
  if (!run || !Number.isInteger(run.start) || !Number.isInteger(run.end) ||
      run.start < previousEnd || run.end <= run.start || run.end > length ||
      !Array.isArray(run.marks) || !run.marks.length || run.marks.length > descriptionMarks.length ||
      new Set(run.marks).size !== run.marks.length ||
      run.marks.some((mark: DescriptionMark) => !descriptionMarks.includes(mark))) return false;
  previousEnd = run.end;
 }
 return true;
}

export function sliceDescription({text, formatting}: FormattedDescription, start: number, end = text.length): FormattedDescription {
 return {
  text: text.slice(start, end),
  formatting: formatting.filter(run => run.start < end && run.end > start).map(run => ({
   start: Math.max(run.start, start) - start,
   end: Math.min(run.end, end) - start,
   marks: run.marks
  }))
 };
}

export function appendDescription(content: FormattedDescription, text: string, marks: DescriptionMark[] = []) {
 if (!text) return;
 const start = content.text.length;
 content.text += text;
 if (!marks.length) return;
 const last = content.formatting.at(-1);
 if (last?.end === start && last.marks.join() === marks.join()) last.end = content.text.length;
 else content.formatting.push({start, end: content.text.length, marks});
}

export function readDescription(text: string, formatting: unknown): FormattedDescription {
 if (validDescriptionFormatting(formatting, text.length)) return {text, formatting};
 const result: FormattedDescription = {text: '', formatting: []};
 // Import the inline markup used by the original description editor.
 function readInline(line: string, marks: DescriptionMark[] = []) {
  const token = /(?<!\*)(\*{1,12})([^*\n]+?)\1(?!\*)|(__)([^_\n]+?)__|(==)([^=\n]+?)==/g;
  let start = 0;
  for (const match of line.matchAll(token)) {
   appendDescription(result, line.slice(start, match.index), marks);
   const styles: DescriptionMark[] = match[1] ? match[1].length === 1 ? ['italic'] :
    match[1].length % 2 ? ['bold', 'italic'] : ['bold'] : match[3] ? ['underline'] : ['highlight'];
   readInline(match[2] ?? match[4] ?? match[6], descriptionMarks.filter(mark => marks.includes(mark) || styles.includes(mark)));
   start = match.index + match[0].length;
  }
  appendDescription(result, line.slice(start), marks);
 }
 text.split(/\r?\n/).forEach((line, index) => {
  if (index) appendDescription(result, '\n');
  const spacedStars = /^(\s*\*{3,12})([^*\n]+?)(\*{1,12}(?:[ \t]\*{1,12})+)(\s*)$/.exec(line);
  if (spacedStars && spacedStars[1].trimStart().length === spacedStars[3].replace(/\s/g, '').length) {
   line = spacedStars[1] + spacedStars[2] + spacedStars[3].replace(/\s/g, '') + spacedStars[4];
  }
  readInline(line);
 });
 return result;
}
