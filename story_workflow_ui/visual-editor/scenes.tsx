import React from 'react';
import {SceneScope} from './Editable';
import {legacySceneMeta} from '@legacy-scenes';

type SceneMetaEntry = {duration:number;shots:Array<{from:number;to:number;label?:string}>};
const localSceneMeta:Record<string,SceneMetaEntry>={};
const getLegacy=():Record<string,SceneMetaEntry>|undefined=>{try{return legacySceneMeta;}catch{return undefined;}};

export const sceneMeta:Record<string,SceneMetaEntry>=new Proxy(localSceneMeta,{
 get(target,prop,receiver){
  if(Reflect.has(target,prop))return Reflect.get(target,prop,receiver);
  const legacy=getLegacy();
  return legacy?Reflect.get(legacy,prop):undefined;
 },
 set(target,prop,value){
  target[prop as string]=value;
  const legacy=getLegacy();
  if(legacy)legacy[prop as string]=value;
  return true;
 },
 has(target,prop){
  if(Reflect.has(target,prop))return true;
  const legacy=getLegacy();
  return legacy?Reflect.has(legacy,prop):false;
 },
 ownKeys(target){
  const legacy=getLegacy();
  return [...new Set([...(legacy?Reflect.ownKeys(legacy):[]),...Reflect.ownKeys(target)])];
 },
 getOwnPropertyDescriptor(target,prop){
  if(Reflect.has(target,prop))return Reflect.getOwnPropertyDescriptor(target,prop);
  const legacy=getLegacy();
  return legacy?Reflect.getOwnPropertyDescriptor(legacy,prop):undefined;
 },
});

// Legacy scene modules call withScene while this module is still loading.
var cache: Map<string,React.FC<any>> | undefined;
export function withScene(id:string,Component:React.ComponentType<any>):React.FC<any>{
 const wrappers=cache??=new Map<string,React.FC<any>>();
 const key=id+Component.name;
 if(!wrappers.has(key))wrappers.set(key,(props:any)=><SceneScope scene={id} shots={sceneMeta[id]?.shots??[]}><Component {...props}/></SceneScope>);
 return wrappers.get(key)!;
}
