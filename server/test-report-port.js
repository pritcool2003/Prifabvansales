/**
 * TEST-INFRA-RELIABILITY-1: preload for API processes started by test-api.js (`node --require test-report-port.js index.js`). Not a test file.
 * The server is started with PORT=0, so the operating system assigns the port in the same step that binds it; this preload tells the parent which
 * port that was, over the IPC channel that only this child has. The application is unchanged and index.js stays the main module.
 * It does nothing at all without the starter's nonce and IPC channel.
 */
'use strict';
const nonce = process.env.TEST_REPORT_PORT_NONCE;
if (nonce && typeof process.send === 'function') {
  const net = require('net');
  const { EventEmitter } = require('events');
  const report = (message) => { try { process.send({ testReportPort: nonce, pid: process.pid, ...message }, () => {}); } catch { /* the parent is gone */ } };
  net.Server.prototype.emit = function emit(event, ...args) {
    if (event === 'listening') {
      const address = this.address();
      if (address && typeof address === 'object') report({ event: 'listening', port: address.port, address: address.address });
    } else if (event === 'error') {
      report({ event: 'error', code: args[0] && args[0].code, message: args[0] && args[0].message });
    } else if (event === 'request' && args[0] && args[0].headers && args[0].headers['x-test-instance-probe'] && args[1]) {
      args[1].setHeader('X-Test-Instance', nonce); // answers "which process are you?" only when a probe asks
    }
    return EventEmitter.prototype.emit.call(this, event, ...args);
  };
  process.on('disconnect', () => process.exit(86)); // the test process is gone: never outlive it
  process.channel.unref(); // the listener above must not keep a process alive that would otherwise end
}
