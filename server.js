const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));

const STAFF_PIN = '1234'; // ←スタッフ用暗証番号

const tables = {};
let allOrders = new Array();
for (let i = 1; i <= 6; i++) {
  tables[i] = { remainingSeconds: 3600, isStarted: false, isPaused: false, adults: 0, children: 0, adultQty: 0, childQty: 0, totalAmount: 0, bill: null };
}
function recalc(n) {
  const t = tables[n]; if (!t) return;
  let a = 0, c = 0;
  allOrders.forEach(o => { if (String(o.table) === String(n) && o.isOrder && o.status !== 'unavailable') { a += Number(o.adultQty)||0; c += Number(o.childQty)||0; } });
  t.adultQty = a; t.childQty = c; t.totalAmount = (a * 220) + (c * 150);
}
function syncAll() { io.emit('state sync', { tables: tables, orders: allOrders }); }

setInterval(() => {
  let chg = false;
  for (let i = 1; i <= 6; i++) { if (tables[i].isStarted && !tables[i].isPaused && tables[i].remainingSeconds > 0) { tables[i].remainingSeconds--; chg = true; } }
  if (chg) syncAll();
}, 1000);

io.on('connection', socket => {
  syncAll();
  socket.on('request sync', syncAll);
  socket.on('start session', d => {
    if (String(d.pin) !== STAFF_PIN) {
      socket.emit('pin error', '暗証番号が違います（スタッフ専用）');
      return;
    }
    const n = String(d.table);
    if (tables[n]) {
      tables[n] = { remainingSeconds: 3600, isStarted: true, isPaused: false, adults: Number(d.adults)||0, children: Number(d.children)||0, adultQty: 0, childQty: 0, totalAmount: 0, bill: null };
      syncAll();
    }
  });
  socket.on('toggle pause', n => { if (tables[n] && tables[n].isStarted) { tables[n].isPaused = !tables[n].isPaused; syncAll(); } });
  socket.on('new order', d => {
    const t = tables[d.table];
    if (t && d.isOrder) {
      if (t.children === 0 && Number(d.childQty) > 0) d.warn = '⚠️子供0名なのに子供注文';
      if (t.adults === 0 && Number(d.adultQty) > 0) d.warn = '⚠️大人0名なのに大人注文';
    }
    d.status = 'preparing'; allOrders.unshift(d); recalc(d.table); io.emit('receive order', d); syncAll();
  });
  socket.on('mark delivered', id => { const o = allOrders.find(x => x.id === id); if (o) o.status = 'delivered'; syncAll(); });
  socket.on('call pickup', d => {
    if (d.orderId) { const o = allOrders.find(x => x.id === d.orderId); if (o) o.status = 'unavailable'; }
    recalc(d.table);
    allOrders.unshift({ id: 'u-' + Date.now(), table: String(d.table), item: '🚫 料理をお出しできません（料金除外済）', time: new Date().toLocaleTimeString(), isOrder: false, status: 'unav_notice' });
    io.emit('receive pickup', { table: String(d.table) }); syncAll();
  });
  socket.on('send bill', d => { if (tables[d.table]) tables[d.table].bill = { amount: Number(d.amount), register: d.register }; syncAll(); });
  socket.on('reset table', n => {
    if (tables[n]) {
      tables[n] = { remainingSeconds: 3600, isStarted: false, isPaused: false, adults: 0, children: 0, adultQty: 0, childQty: 0, totalAmount: 0, bill: null };
      allOrders = allOrders.filter(x => String(x.table) !== String(n)); syncAll(); io.emit('table reset', String(n));
    }
  });
});
server.listen(3000, '0.0.0.0', () => console.log('起動完了: ポート3000'));
