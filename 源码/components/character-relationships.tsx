import {characterRelationshipCards,type CharacterRelationshipItem} from '@/lib/character-relationships';

export default function CharacterRelationships({items,formatText=(text:string)=>text}:{items:CharacterRelationshipItem[];formatText?:(text:string)=>string}){
  return <div className="character-relationships">{characterRelationshipCards(items).map(card=><article className="character-card" key={card.id}>
    <h5 className="character-card-name">{card.name}</h5>
    {card.descriptions.length>0&&<p className="character-card-description">{formatText(card.descriptions.map(text=>text.replace(/[。；;]+$/,'')).join('；'))}</p>}
  </article>)}</div>;
}
