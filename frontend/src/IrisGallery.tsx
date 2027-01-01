import { pigments, validIris, type Iris } from './iris';
import './iris.css';
const swatches: Record<Iris,string> = {original:'#aaa',espresso:'#694128',chestnut:'#a55c32',amber:'#da983c',fern:'#729460',slate:'#94a9b5',fjord:'#558dc3'};
const shades:Record<Iris,[string,string]> = {
  original:['Original','Rétablit la texture d’origine des deux iris sans toucher au regard.'],
  espresso:['Espresso','un brun profond'], chestnut:['Chestnut','un brun cuivré'],
  amber:['Amber','un ambre doré'], fern:['Fern','un vert fougère'],
  slate:['Mist','un gris perle'], fjord:['Fjord','un bleu froid']
};
export function IrisGallery({value,legacy,change}:{value?:Iris;legacy:boolean;change:(key:Iris)=>void}){
 const active=validIris(value);
 return <fieldset className="iris-gallery">
   <legend>Iris <span>· Save via Export</span></legend>
   <div className="iris-grid">
    {(Object.keys(pigments) as Iris[]).map(key=>{
      const [name,description]=shades[key];
      const blocked=legacy && key!=='original';
      const selected=key===active;
      return <button type="button" key={key} data-iris={key} aria-pressed={selected}
        aria-disabled={blocked} aria-describedby="iris-note"
        data-help={key==='original'?description:`Essaie ${description} sur les deux iris, avant enregistrement.${blocked?' Choisissez Full ou Lite pour voir la teinte.':''}`}
        onClick={()=>{if(!blocked && !selected)change(key)}}>
        <i aria-hidden style={{color:swatches[key]}} />
        <span>{name}</span>{selected&&<b aria-hidden="true">✓</b>}
      </button>
    })}
   </div>
   <small id="iris-note" role="status">{legacy?`Legacy · Original shown. Choose Full or Lite for color.${active!=='original'?` ${shades[active][0]} paused.`:''}`:`${shades[active][0]} · Both eyes · Save with appearance`}</small>
 </fieldset>;
}