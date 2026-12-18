type SceneMetaEntry = {duration:number;shots:Array<{from:number;to:number;label?:string}>};

/** Duration and shot ranges of each scene in the open project, filled by installCompositionProject. */
export const sceneMeta:Record<string,SceneMetaEntry>={};

const noScene:SceneMetaEntry=Object.freeze({duration:1,shots:[]}) as SceneMetaEntry;
/** Meta of a scene, or an empty one-frame scene while the project is still loading (the first render has no project yet). */
export const metaOf=(id:string):SceneMetaEntry=>sceneMeta[id]??noScene;
