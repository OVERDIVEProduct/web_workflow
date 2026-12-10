const n = (id,type,config={}) => ({id,type,data:{config}});
const e = (source,target,sourceHandle='main') => ({id:`${source}-${target}-${sourceHandle}`,source,target,sourceHandle});
export const chain = () => ({id:'s10-chain',nodes:[
 n('t','manualTrigger',{initialItems:[{batch:'A'},{batch:'B'}]}),
 n('h','httpRequest',{url:'https://httpbin.org/s10-products',query:[{name:'batch',value:'{{$json.batch}}'}]}),
 n('split','splitOut',{fieldPath:'products',includeOtherFields:true}),
 n('f','filter',{field:'products.active',operator:'eq',value:true}),
 n('if','if',{field:'products.price',operator:'gte',value:50}),
 n('set','set',{keepOtherFields:false,fields:[{name:'batch',value:'{{$node["t"].item.json.batch}}'},{name:'price',value:'{{$json.products.price}}'},{name:'literal',value:'{{$json.products.price}}',valueMode:'fixed'}]}),
 n('sort','sort',{fields:[{field:'price',direction:'desc'}]}),n('limit','limit',{count:1}),n('out','output')],
 edges:[e('t','h'),e('h','split'),e('split','f'),e('f','if'),e('if','set','true'),e('if','set','false'),e('set','sort'),e('sort','limit'),e('limit','out')]});
export const products = batch => ({products:batch==='A'?[{price:20,active:true},{price:80,active:true},{price:100,active:false}]:[{price:40,active:true},{price:90,active:true}]});
export const fetchProducts = async url => new Response(JSON.stringify(products(new URL(url).searchParams.get('batch'))));
export const outRows = (r,id='out')=>r.nodeRuns.filter(n=>n.nodeId===id).flatMap(n=>id==='out'?n.inputItems.map(i=>i.json):n.outputItemsByPort.main.map(i=>i.json));
export const expectedRows = [{batch:'B',price:40,literal:'{{$json.products.price}}'},{batch:'B',price:90,literal:'{{$json.products.price}}'}];
