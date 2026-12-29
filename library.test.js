import test from 'node:test';
import assert from 'node:assert/strict';
import { videoUrl } from './library.js';

test('normalises video links and rejects other origins', () => {
  assert.equal(videoUrl('https://youtu.be/abcdefghijk?t=30'), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(videoUrl('https://www.youtube.com/shorts/abcdefghijk'), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(videoUrl('https://m.facebook.com/reel/12345/?mibextid=abc'), 'https://www.facebook.com/reel/12345');
  assert.equal(videoUrl('https://youtube.com.example.org/watch?v=abcdefghijk'), null);
  assert.equal(videoUrl('http://localhost/video'), null);
});
