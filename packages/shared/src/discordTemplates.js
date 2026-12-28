// Editable message content only. Selecting a template cannot select a connection or audience.
const card = (title, content, color, showRank = false) =>
  Object.freeze({ title, content, color, showRank, showTime: true, combine: true, format: 'embed' });

export const discordTemplates = Object.freeze({
  live: card('大安區 YouBike 即時排行',
    '{{$json.站點}}　可借 {{$json.可借車輛}} 輛，空位 {{$json.可還車位}} 個', '#E4B540', true),
  commute: card('早安通勤情報',
    '{{$json.站點}}　可借 {{$json.可借車輛}} 輛，可還 {{$json.可還車位}} 輛', '#269985', true),
  highOrder: card('高額訂單待審核',
    '{{$json.orderId}}　{{$json.product}} × {{$json.quantity}}　NT$ {{$json.amount}}', '#DA6640'),
  stock: card('商品庫存不足提醒',
    '{{$json.sku}}　{{$json.product}}　剩餘 {{$json.stock}} 件', '#C38318'),
  signup: card('報名資格審核通過', '{{$json.registrationId}}　已通過', '#5279D4'),
  incident: card('系統異常通報', '{{$json.service}}　{{$json.message}}', '#BE465E'),
});
