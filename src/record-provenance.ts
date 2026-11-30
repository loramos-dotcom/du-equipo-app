/** Separate an explicit PDF citation without hiding surrounding working notes. */
export function recordProvenanceRange(value:string){
 const match=/(?:^|\s)(Fuente:\s*[^\n]*?\.pdf(?:,\s*p[aá]gina\s*\d+(?:\s*[-–]\s*\d+)?)?(?:,\s*sin fecha indicada)?\.?)/iu.exec(value);
 if(!match)return null;
 const source=match[1],start=match.index+match[0].indexOf(source);
 return {source,start,end:start+source.length};
}

export function recordProvenance(value:string){
 const range=recordProvenanceRange(value);
 if(!range)return {description:value.trim(),source:''};
 const {source,start,end}=range;
 return {description:(value.slice(0,start)+value.slice(end)).trim(),source};
}
