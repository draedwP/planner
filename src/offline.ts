export async function verifyOffline(repair: boolean): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
    throw Error("Offline access is not supported in this browser");
  const serviceWorker = navigator.serviceWorker;
  const registration = serviceWorker.controller ? undefined : await serviceWorker.ready;
  const worker = serviceWorker.controller ?? registration?.active;
  if (!worker) throw Error("No active offline worker");
  return new Promise<boolean>((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      channel.port1.close();
      reject(Error("Offline worker did not respond"));
    }, 10000);
    channel.port1.onmessage = event => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(event.data === true);
    };
    worker.postMessage({type:"daymark-offline",repair},[channel.port2]);
  });
}
