export function countOf(n: number, word: string): string {
  // 中文量词没有复数形式，只对纯英文单词加 s，避免出现「2 片段s」。
  return `${n} ${n === 1 || !/^[A-Za-z]+$/.test(word) ? word : `${word}s`}`;
}
