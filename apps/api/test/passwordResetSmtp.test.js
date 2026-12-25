import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { sendSmtpMessage } from '../src/verificationEmail.js';

const message={to:'test@example.test',subject:'Reset test',body:'A single-use reset link'};
class SmtpSocket extends EventEmitter {
  constructor(mode) {super();this.mode=mode;this.commands=[];}
  write(command) {
    this.commands.push(command);
    queueMicrotask(()=>{
      if (command==='QUIT\r\n') {this.emit('close');return;}
      if (this.mode==='recipient' && command.startsWith('RCPT')) {this.emit('data',Buffer.from('550 rejected\r\n'));return;}
      if (command.startsWith('From:')) {
        if(this.mode==='timeout') return;
        if(this.mode==='disconnect') {this.emit('close');return;}
        if(this.mode==='rejected') {this.emit('data',Buffer.from('554 rejected\r\n'));return;}
      }
      this.emit('data',Buffer.from(command==='DATA\r\n'?'354 continue\r\n':'250 accepted\r\n'));
    });
  }
  destroy() {this.destroyed=true;this.emit('close');}
}

test('SMTP acceptance succeeds even when QUIT has no reply',async()=>{
  const socket=new SmtpSocket('accepted');
  await sendSmtpMessage(message,{connect:async()=>socket});
  assert.equal(socket.destroyed,true);
  assert.equal(socket.listenerCount('data'),0);
  assert.equal(socket.listenerCount('error'),0);
});

test('SMTP rejects are definite failures; disconnect after DATA is unknown',async()=>{
  for(const mode of ['recipient','rejected','disconnect']) {
    const socket=new SmtpSocket(mode);
    await assert.rejects(sendSmtpMessage(message,{connect:async()=>socket}),error=>error.definitelyNotSent===(mode!=='disconnect'));
    assert.equal(socket.destroyed,true);
  }
  await assert.rejects(sendSmtpMessage(message,{connect:async()=>{throw new Error('connection failed');}}),error=>error.definitelyNotSent===true);
});

test('SMTP timeout after submitting DATA is bounded and preserves an ambiguous link',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const socket=new SmtpSocket('timeout');
  const pending=sendSmtpMessage(message,{connect:async()=>socket});
  const checked=assert.rejects(pending,error=>error.definitelyNotSent===false);
  // Flush the MAIL/RCPT/DATA exchanges before advancing the response deadline.
  for(let i=0;i<20;i++) await Promise.resolve();
  t.mock.timers.tick(15001);
  await checked;
  assert.equal(socket.destroyed,true);
});
