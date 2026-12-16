import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { translate } from '../i18n.ts';
import { endingOf, resolveParticles as r } from '../particles.ts';

describe('the word before a particle', () => {
  it('reads Hangul by its last final consonant', () => {
    expect(endingOf('상하이')).toBe('vowel');
    expect(endingOf('서울')).toBe('rieul');
    expect(endingOf('도쿄 공항')).toBe('consonant');
    expect(endingOf('ㅋㅋ')).toBe('consonant');
    expect(endingOf('ㅠㅠ')).toBe('vowel');
  });

  it('reads numbers as they are said aloud', () => {
    const cases: [string, string][] = [
      ['0', 'consonant'], // 영
      ['1', 'rieul'], // 일
      ['2', 'vowel'], // 이
      ['3', 'consonant'], // 삼
      ['4', 'vowel'], // 사
      ['5', 'vowel'], // 오
      ['6', 'consonant'], // 육
      ['7', 'rieul'], // 칠
      ['8', 'rieul'], // 팔
      ['9', 'vowel'], // 구
      ['22', 'vowel'], // 이십이
      ['50', 'consonant'], // 오십
      ['100', 'consonant'], // 백
      ['1000', 'consonant'], // 천
      ['1,500', 'consonant'], // 천오백
      ['1,505', 'vowel'], // 천오백오
      ['10,000', 'consonant'], // 만
      ['300,000', 'consonant'], // 삼십만
      ['100000000', 'consonant'], // 억
      ['1000000000000', 'vowel'], // 조
      ['1.5', 'vowel'], // 일 점 오
      ['2.0', 'consonant'], // 이 점 영
      ['50%', 'vowel'], // 오십 퍼센트
      ['50만', 'consonant'],
      ['₩3,000', 'consonant'],
    ];
    for (const [text, ending] of cases) expect([text, endingOf(text)]).toEqual([text, ending]);
  });

  it('reads capital codes and single letters by the letter name, other Latin words by spelling', () => {
    const cases: [string, string][] = [
      ['HKG', 'vowel'], // 에이치케이지
      ['ICN', 'consonant'], // 엔
      ['JFK', 'vowel'],
      ['BCL', 'rieul'], // 엘
      ['CDR', 'rieul'], // 알
      ['AB3K7', 'rieul'], // 칠
      ['A', 'vowel'],
      ['m', 'consonant'],
      ['Robo', 'vowel'],
      ['Dana', 'vowel'],
      ['Theo', 'vowel'],
      ['Max', 'vowel'], // 맥스
      ['Jun', 'consonant'],
      ['Sam', 'consonant'],
      ['Young', 'consonant'],
      ['Jack', 'consonant'],
      ['Jane', 'consonant'], // 제인
      ['iPhone', 'consonant'],
      ['Paul', 'rieul'],
      ['Kyle', 'rieul'],
    ];
    for (const [text, ending] of cases) expect([text, endingOf(text)]).toEqual([text, ending]);
  });

  it('looks past closing brackets, quotes, emoji and spaces', () => {
    expect(endingOf('“바다”')).toBe('vowel');
    expect(endingOf("'사과'")).toBe('vowel');
    expect(endingOf('카드 (빨강)')).toBe('consonant');
    expect(endingOf('[Robo]')).toBe('vowel');
    expect(endingOf('Robo 🤖')).toBe('vowel');
    expect(endingOf('하트❤️')).toBe('vowel');
    expect(endingOf('👨‍👩‍👧')).toBe(null);
    expect(endingOf('')).toBe(null);
  });
});

describe('resolving particle pairs', () => {
  it('이(가) 을(를) 은(는) 과(와) 아(야), written either way round', () => {
    expect(r('22을(를) 사양하고')).toBe('22를 사양하고');
    expect(r('50이(가) 여섯 번째')).toBe('50이 여섯 번째');
    expect(r('Robo은(는) 낮아요')).toBe('Robo는 낮아요');
    expect(r('Robo는(은)')).toBe('Robo는');
    expect(r('도쿄을(를) 샀어요')).toBe('도쿄를 샀어요');
    expect(r('서울을(를) 샀어요')).toBe('서울을 샀어요');
    expect(r('Jun과(와) 함께')).toBe('Jun과 함께');
    expect(r('Dana과(와) 함께')).toBe('Dana와 함께');
    expect(r('민준아(야)')).toBe('민준아');
    expect(r('지수아(야)')).toBe('지수야');
    expect(r('HKG을(를)')).toBe('HKG를');
    expect(r('ICN을(를)')).toBe('ICN을');
  });

  it('(으)로: 으로 after a consonant, 로 after a vowel or ㄹ', () => {
    expect(r('상하이(으)로 갈까요?')).toBe('상하이로 갈까요?');
    expect(r('서울(으)로')).toBe('서울로');
    expect(r('뉴욕(으)로')).toBe('뉴욕으로');
    expect(r('반대 0(으)로')).toBe('반대 0으로');
    expect(r('반대 1(으)로')).toBe('반대 1로');
    expect(r('반대 3(으)로')).toBe('반대 3으로');
    expect(r('9(으)로써')).toBe('9로써');
    expect(r('Paul(으)로부터')).toBe('Paul로부터');
  });

  it('(이)…: 이라고/라고, 이에요/예요, 이었/였', () => {
    expect(r('“바다”(이)라고 답했어요')).toBe('“바다”라고 답했어요');
    expect(r('“바닷물”(이)라고 답했어요')).toBe('“바닷물”이라고 답했어요');
    expect(r('“서울”(이)라고')).toBe('“서울”이라고');
    expect(r('답은 “하늘”(이)에요.')).toBe('답은 “하늘”이에요.');
    expect(r('답은 “바다”(이)에요.')).toBe('답은 “바다”예요.');
    expect(r('가진 돈은 1,500(이)에요.')).toBe('가진 돈은 1,500이에요.');
    expect(r('다음은 2(이)에요.')).toBe('다음은 2예요.');
    expect(r('Robo(이)었어요')).toBe('Robo였어요');
    expect(r('친구(이)나 가족')).toBe('친구나 가족');
    expect(r('하늘이에요(예요)')).toBe('하늘이에요');
    expect(r('바다예요(이에요)')).toBe('바다예요');
  });

  it('several pairs in one text each follow their own word', () => {
    expect(r('Dana 님의 7이(가) 낮아서 22을(를) 가져가요.')).toBe('Dana 님의 7이 낮아서 22를 가져가요.');
  });

  it('falls back to the consonant form when the word cannot be read', () => {
    expect(r('👨‍👩‍👧을(를)')).toBe('👨‍👩‍👧을');
    expect(r('(으)로')).toBe('으로');
  });

  it('leaves other brackets alone', () => {
    const t = '충성스러운 신하(선)와 악의 하수인(악), 제시어(바다)가 보여요 (남은 시도 2번).';
    expect(r(t)).toBe(t);
  });
});

describe('translate', () => {
  const game = { ko: { 'g.buy': '{city}을(를) 샀어요.', 'g.go': '{space}(으)로 가요.' }, en: { 'g.buy': 'Bought {city}(s).', 'g.go': 'Go to {space}.' } };

  it('resolves pairs in Korean once the values are filled in', () => {
    expect(translate('ko', 'g.buy', { city: '도쿄' }, game)).toBe('도쿄를 샀어요.');
    expect(translate('ko', 'g.buy', { city: '서울' }, game)).toBe('서울을 샀어요.');
    expect(translate('ko', 'g.go', { space: '상하이' }, game)).toBe('상하이로 가요.');
    expect(translate('ko', 'lobby.inviteHint', { code: 'AB3K7' })).toContain('코드 AB3K7을 입력');
    expect(translate('ko', 'lobby.inviteHint', { code: 'AB3KG' })).toContain('코드 AB3KG를 입력');
  });

  it('leaves English as it is', () => {
    expect(translate('en', 'g.buy', { city: 'Tokyo' }, game)).toBe('Bought Tokyo(s).');
  });
});

/** Every Korean text in the source, as raw file contents. */
function sources(dir: string, out: [string, string][] = []): [string, string][] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__' && name !== 'shots') sources(p, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push([p, readFileSync(p, 'utf8')]);
  }
  return out;
}

describe('Korean texts', () => {
  const files = sources(join(import.meta.dirname, '..', '..'));

  it('write a pair, never a bare particle, right after a {value} (its word is not known in advance)', () => {
    // A value then (optionally) a closing quote (a particle after a bracket belongs to the word before the bracket), then a particle that changes with the word before it.
    const bare = /\{[A-Za-z]+\}[”’"']?(이|가|을|를|은|는|과|와|아|야|으로|로|이에요|예요|이라고|라고|이었|였)(?=[\s.,!?'”"]|$)/gm;
    const found = files.flatMap(([p, src]) => [...src.matchAll(bare)].map((m) => `${p}: ${m[0]}`));
    expect(found).toEqual([]);
  });

  it('use only pairs the resolver knows', () => {
    // A misspelt pair such as 을(이) would reach the screen as written.
    const P = '(?:이에요|예요|이|가|을|를|은|는|과|와|아|야)';
    const pairs = new RegExp(`${P}\\(${P}\\)`, 'g');
    const known = new Set(['이(가)', '가(이)', '을(를)', '를(을)', '은(는)', '는(은)', '과(와)', '와(과)', '아(야)', '야(아)', '이에요(예요)', '예요(이에요)']);
    const found = files.flatMap(([p, src]) => [...src.matchAll(pairs)].filter((m) => !known.has(m[0])).map((m) => `${p}: ${m[0]}`));
    expect(found).toEqual([]);
  });
});
