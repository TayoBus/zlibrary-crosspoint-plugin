// Globals provided by the CrossPoint plugin host page and firmware scripts.
declare const CrossPoint: {
  registerPlugin: (fn: (container: HTMLElement, api: any) => void) => void;
};
declare const JSZip: any;
declare const convertEpubFile: any;
declare const getMetadataFilenameForEpub: any;
