"""Isolated Vite browser test routes. No requests to live services."""
BASE = "http://127.0.0.1:5197"


def isolate(route):
    url = route.request.url
    if url.startswith(BASE + "/") and not url[len(BASE)+1:].startswith(("api/", "backend/", "collab/")):
        route.continue_()
    else:
        route.abort()


def transport(route):
    # Replace only the transport. Feed genuine peer updates into the editor's Y.Doc.
    response = route.fetch()
    route.fulfill(response=response, body=response.text() + """
WebsocketProvider.prototype.connect = function () {
  const peer = new Y.Doc();
  const seed = JSON.parse(sessionStorage.getItem('seed'));
  for (const node of seed.nodes) {
    const record = new Y.Map();
    peer.getMap('nodes').set(node.id,record);
    writeNode(record, {...node, draggable:true, connectable:true});
  }
  for (const group of seed.groups ?? []) peer.getMap("templateGroups").set(group.id,JSON.stringify(group));
  if (seed.groups?.length) for (const edge of seed.edges) peer.getMap("edges").set(edge.id,JSON.stringify(edge));
  peer.getMap('workflowMetadata').set('initialized',true);
  const receive = () => Y.applyUpdate(this.doc,Y.encodeStateAsUpdate(peer),this);
  receive();
  window.remoteMove = () => {
    peer.getMap('nodes').get('http-1').set('x',123);
    receive();
  };
  window.documentVersion = () => Array.from(Y.encodeStateVector(this.doc));
  if (sessionStorage.getItem("mockReceipts")) {
    this.wsconnected = true;
    // Match the provider open event so its idle timer sees a live test socket.
    this.wsLastMessageReceived = Date.now();
    this.ws = {readyState: WebSocket.OPEN, close() {}, send: bytes => {
      const request = decoding.createDecoder(bytes);
      if (decoding.readVarUint(request) !== YJS_DURABILITY_MESSAGE) return;
      this.wsLastMessageReceived = Date.now();
      const receipt = encoding.createEncoder();
      encoding.writeVarString(receipt, JSON.stringify({
        id: decoding.readVarUint(request), updateSeq: 1, boardRevision: 1,
        moduleRevisions: {canvas: 1, workflow: 1}
      }));
      queueMicrotask(() => this.messageHandlers[YJS_DURABILITY_MESSAGE](
        null, decoding.createDecoder(encoding.toUint8Array(receipt)), this, true));
    }};
    this.emit("status", [{status:"connected"}]);
  }
  this.synced = true;
};
""")
