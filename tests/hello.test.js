const assert = require('assert');
const http = require('http');
const server = require('../src/index.js');

const PORT = process.env.PORT || 3000;

// Wait for the server to be listening
server.on('listening', () => {
  http.get(`http://localhost:${PORT}/hello`, (res) => {
    try {
      assert.strictEqual(res.statusCode, 200);
      
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          assert.strictEqual(parsed.message, 'Hello from DTaaS!');
          assert.strictEqual(parsed.worker, 'worker-1');
          assert.ok(parsed.timestamp);
          
          console.log('Test passed!');
          server.close();
          process.exit(0);
        } catch (err) {
          console.error('JSON parse or assert error:', err);
          server.close();
          process.exit(1);
        }
      });
    } catch (err) {
      console.error('Status code assert error:', err);
      server.close();
      process.exit(1);
    }
  }).on('error', (err) => {
    console.error('Test request failed:', err);
    server.close();
    process.exit(1);
  });
});

// Handle timeout just in case
setTimeout(() => {
  console.error('Test timed out!');
  server.close();
  process.exit(1);
}, 5000);
