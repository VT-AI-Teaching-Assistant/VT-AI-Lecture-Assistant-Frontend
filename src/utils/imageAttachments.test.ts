import { describe, expect, it } from '@jest/globals';
import {
  base64Bytes,
  checkImageFile,
  MAX_IMAGE_EDGE,
  MAX_IMAGES,
  MAX_ORIGINAL_BYTES,
  scaledSize,
  splitImagePlaceholders,
} from './imageAttachments';

describe('scaledSize', () => {
  it('leaves images within the limit alone', () => {
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(scaledSize(MAX_IMAGE_EDGE, 100)).toEqual({ width: MAX_IMAGE_EDGE, height: 100 });
  });

  it('scales the longest edge down to the limit, keeping the aspect ratio', () => {
    expect(scaledSize(3136, 1568)).toEqual({ width: 1568, height: 784 });
    expect(scaledSize(1000, 4000, 2000)).toEqual({ width: 500, height: 2000 });
  });

  it('never makes a side zero', () => {
    expect(scaledSize(10000, 1, 1000)).toEqual({ width: 1000, height: 1 });
  });
});

describe('checkImageFile', () => {
  const png = { type: 'image/png', size: 1000 };

  it('accepts the four image types', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
      expect(checkImageFile({ type, size: 1000 }, 0)).toBeNull();
    }
  });

  it('refuses other types, files over the size cap, and a fourth image', () => {
    expect(checkImageFile({ type: 'application/pdf', size: 1000 }, 0)).toMatch(/PNG, JPEG/);
    expect(checkImageFile({ type: 'image/svg+xml', size: 1000 }, 0)).toMatch(/PNG, JPEG/);
    expect(checkImageFile({ type: 'image/png', size: MAX_ORIGINAL_BYTES + 1 }, 0)).toMatch(/at most/);
    expect(checkImageFile(png, MAX_IMAGES - 1)).toBeNull();
    expect(checkImageFile(png, MAX_IMAGES)).toMatch(/up to 3 images/);
  });
});

describe('base64Bytes', () => {
  it('counts decoded bytes, including padding', () => {
    expect(base64Bytes('YWJj')).toBe(3);
    expect(base64Bytes('YWI=')).toBe(2);
    expect(base64Bytes('YQ==')).toBe(1);
  });
});

describe('splitImagePlaceholders', () => {
  it('returns the question unchanged when there are no placeholders', () => {
    expect(splitImagePlaceholders('When is HW2 due?')).toEqual({ descriptions: [], question: 'When is HW2 due?' });
  });

  it('pulls described and bare placeholders off the start, in order', () => {
    const saved = [
      "[Image not saved: Screenshot of a Python traceback: KeyError 'name', line 17]",
      '[Image not saved]',
      '[Image not saved: Photo of a recursion tree]',
      'Can you help with these?',
    ].join('\n');
    expect(splitImagePlaceholders(saved)).toEqual({
      descriptions: ["Screenshot of a Python traceback: KeyError 'name', line 17", null, 'Photo of a recursion tree'],
      question: 'Can you help with these?',
    });
  });

  it('keeps a multi-line question after the placeholders', () => {
    expect(splitImagePlaceholders('[Image not saved]\nline one\nline two')).toEqual({
      descriptions: [null],
      question: 'line one\nline two',
    });
  });

  it('ignores the phrase anywhere but a whole leading line', () => {
    const text = 'Why does it say [Image not saved] here?\n[Image not saved]';
    expect(splitImagePlaceholders(text)).toEqual({ descriptions: [], question: text });
  });
});
