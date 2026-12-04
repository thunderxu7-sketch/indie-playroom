/* The game retains its own glue, worklets, canvas, audio and IndexedDB setup. */
(() => {
  const assets = JSON.parse(document.currentScript.dataset.assets);
  const entries = new Map(Object.entries(assets).map(([name, asset]) => [new URL(name, document.baseURI).href, asset]));
  const fetchFile = window.fetch.bind(window);
  window.fetch = async function (input, options) {
    const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
    const asset = entries.get(url.href);
    if (!asset) return fetchFile(input, options);
    const buffers = await Promise.all(asset.parts.map(async id => {
      const part = await fetchFile(new URL("../../files/" + id + ".part", document.baseURI), options);
      if (!part.ok) throw Error("Could not load game data (" + part.status + ")");
      const data = new Uint8Array(await part.arrayBuffer());
      if (data.length < 4 || new DataView(data.buffer).getUint32(0) !== 0x49505231) throw Error("Invalid game data block");
      return data.subarray(4);
    }));
    const stream = new Blob(buffers).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream, {headers: {"Content-Type": asset.type, "Content-Length": String(asset.size)}});
  };
})();
