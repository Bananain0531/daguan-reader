import type {CharacterIdentity} from './analysis-types';

export type CharacterRelationshipItem={text:string;citation?:string;character?:CharacterIdentity};
export type CharacterRelationshipCard={id:string;name:string;aliases:string[];descriptions:string[];citations:string[]};
type Parsed={name:string;aliases:string[];description:string;citation?:string;qualified:boolean};

function key(value:string){return value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[‘’]/g,"'").replace(/[·•]/g,' ').replace(/\s+/g,' ').trim();}
function clean(value:string){return value.trim().replace(/^\s*(?:[-*•]\s+|\d+[.)、]\s*)/,'').replace(/\*\*/g,'').trim();}
function qualified(value:string){return /(?:父亲|母亲|父辈|老人|老\s*[\p{L}]|小\s*[A-Za-z]|\b(?:father|mother|old|elder|senior|junior)\b|\b(?:sr|jr)\b\.?)/iu.test(value);}
function subject(prefix:string):{name:string;rest:string}{
  // A relation's other party remains in the description. Mentioning someone
  // is never evidence that this entry belongs to that other person's card.
  const relation=prefix.match(/^(.+?)(\s*(?:与|和|及|&|\band\b)\s*.+)$/iu);
  return relation?{name:relation[1].trim(),rest:relation[2].trim()}:{name:prefix.trim(),rest:''};
}
function splitName(value:string):{name:string;aliases:string[]}{
  const alias=value.match(/^(.+?)\s*[（(]([^（）()]+)[）)]$/u);
  if(!alias||qualified(alias[2]))return {name:value,aliases:[]};
  const names=alias[2].replace(/^(?:又名|别名|also known as|aka)\s*[:：]?\s*/i,'').split(/\s*[、,/／]\s*/).filter(Boolean);
  if(names.some(name=>name.length>100||/[。；;：:]/.test(name)))return {name:value,aliases:[]};
  return {name:alias[1].trim(),aliases:names};
}
function parseLegacy(text:string):{name:string;aliases:string[];description:string}{
  const value=clean(text),colon=value.search(/[:：]/);
  if(colon>0&&colon<=100){
    const selected=subject(value.slice(0,colon)),identity=splitName(selected.name);
    return {...identity,description:[selected.rest,value.slice(colon+1).trim()].filter(Boolean).join('：')};
  }
  // Only a leading subject can establish a legacy identity. No scan through
  // the narrative, and no guessed translation between Chinese/English names.
  const latin=value.match(/^((?:(?:老|小)\s*)?[\p{Lu}][\p{L}\p{M}'’.-]*(?:\s+(?:(?:de|du|van|von|of|the)\s+)?[\p{Lu}][\p{L}\p{M}'’.-]*){0,5}(?:\s*[（(][^（）()]{1,30}[）)])?)(?=\s|[，,：:与和是在为的]|$)/u);
  if(latin){const identity=splitName(latin[1].trim());return {...identity,description:value.slice(latin[1].length).replace(/^[\s，,:：]+/,'').trim()};}
  const han=value.match(/^([\p{Script=Han}·]{1,14}?)(?=是|为|与|和|曾|因|在|：|:)/u);
  if(han){const identity=splitName(han[1]);return {...identity,description:value.slice(han[1].length).trim()};}
  return {name:'',aliases:[],description:value};
}
function stripLeadingName(text:string,names:string[]){
  const value=clean(text);
  for(const name of [...names].sort((a,b)=>b.length-a.length)){
    if(!value.toLowerCase().startsWith(name.toLowerCase()))continue;
    const rest=value.slice(name.length);
    if(!rest||/^[\s，,:：；;。与和是在为的]/u.test(rest))return rest.replace(/^[\s，,:：]+/,'').trim();
  }
  return value;
}
function parse(item:CharacterRelationshipItem):Parsed{
  const legacy=parseLegacy(item.text),identity=item.character;
  const name=identity?clean(identity.name):legacy.name,aliases=(identity?.aliases||legacy.aliases).map(clean).filter(Boolean);
  return {name,aliases,description:identity?stripLeadingName(item.text,[name,...aliases]):legacy.description,
    ...(item.citation?{citation:item.citation}:{}),qualified:[name,...aliases].some(qualified)};
}
function isShortName(full:string,short:string){
  if(qualified(full)||qualified(short))return false;
  const parts=key(full).split(' '),brief=key(short).split(' ');
  if(parts.length<=brief.length||brief.length!==1)return false;
  // Both a given name and a surname can be an unambiguous short form, but only
  // when exactly one unqualified full subject name in these entries matches.
  return brief[0]===parts[0]||brief[0]===parts.at(-1);
}
export function characterRelationshipCards(items:CharacterRelationshipItem[]):CharacterRelationshipCard[]{
  const entries=items.map(parse),groups:{name:string;aliases:Set<string>;entries:Parsed[];qualified:boolean}[]=[],byName=new Map<string,number>();
  for(const entry of entries){
    const identity=entry.name?key(entry.name):`unknown:${groups.length}`;
    let index=byName.get(identity);
    if(index===undefined){index=groups.length;byName.set(identity,index);groups.push({name:entry.name,aliases:new Set(),entries:[],qualified:entry.qualified});}
    const group=groups[index];group.entries.push(entry);group.qualified ||= entry.qualified;for(const alias of entry.aliases)group.aliases.add(alias);
  }
  const parents=groups.map((_,index)=>index),root=(index:number):number=>parents[index]===index?index:(parents[index]=root(parents[index]));
  for(const [index,group] of groups.entries()){
    if(!group.name||group.qualified)continue;
    const explicit=groups.flatMap((candidate,other)=>other!==index&&!candidate.qualified&&[...candidate.aliases].some(alias=>key(alias)===key(group.name))?[other]:[]);
    const inferred=groups.flatMap((candidate,other)=>other!==index&&isShortName(candidate.name,group.name)?[other]:[]);
    const candidates=[...new Set(explicit.length?explicit:inferred)];
    if(candidates.length===1){const from=root(index),to=root(candidates[0]);if(from!==to)parents[from]=to;}
  }
  const merged=new Map<number,CharacterRelationshipCard>();
  for(const [index,group] of groups.entries()){
    const owner=root(index),canonical=groups[owner],card=merged.get(owner)||{id:canonical.name?key(canonical.name):`character-note-${owner}`,name:canonical.name||'角色说明',aliases:[],descriptions:[],citations:[]};
    if(group.name&&key(group.name)!==key(card.name)&&!card.aliases.some(alias=>key(alias)===key(group.name)))card.aliases.push(group.name);
    for(const alias of group.aliases)if(key(alias)!==key(card.name)&&!card.aliases.some(value=>key(value)===key(alias)))card.aliases.push(alias);
    for(const entry of group.entries){
      const text=entry.description||entry.name;
      if(text&&!card.descriptions.some(value=>key(value)===key(text)))card.descriptions.push(text);
      if(entry.citation&&!card.citations.includes(entry.citation))card.citations.push(entry.citation);
    }
    merged.set(owner,card);
  }
  return [...merged.values()];
}
