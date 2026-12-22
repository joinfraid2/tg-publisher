import test from 'node:test';
import assert from 'node:assert/strict';
import {deviceInfo} from './device-info.mjs';
const ios='Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1';
test('the app describes the device instead of sending the raw user agent',()=>{
  assert.deepEqual(deviceInfo({userAgent:ios,language:'ru-RU'},'1.31'),{deviceModel:'Safari на iPhone',systemVersion:'iOS 18.7',appVersion:'1.31 Web',systemLangCode:'ru'});
  assert.equal(deviceInfo({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'}).deviceModel,'Chrome на Windows');
  assert.equal(deviceInfo({userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'}).systemVersion,'Android 14');
  assert.equal(deviceInfo({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',platform:'MacIntel',maxTouchPoints:5}).deviceModel,'Safari на iPad');
  assert.equal(deviceInfo({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1'}).deviceModel,'Chrome на iPhone');
  assert.equal(deviceInfo({}).appVersion,'Web');
  assert.ok(!JSON.stringify(deviceInfo({userAgent:ios})).includes('Mozilla'));
});
