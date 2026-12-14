import { expect, it } from 'vitest';
import { AliasDetector } from '../src/naming/aliasDetector.js';
import { NameMap } from '../src/naming/nameMap.js';

const words = (wholeWord: boolean): string[] => {
  const detector = new AliasDetector(new NameMap({ oldName: 'Contoso', newName: 'Fabrikam', wholeWord }));
  detector.observe('a.json', 'contosohPay contaso');
  return detector.suggestions.map((s) => s.word).sort();
};

it('suggests only words the run leaves behind', () => {
  expect(words(false)).toEqual(['contaso']);
  expect(words(true)).toEqual(['contaso', 'contosoh']);
});

it('surfaces Car vs Cart as a partial-match suggestion when wholeWord is enabled', () => {
  const detector = new AliasDetector(new NameMap({ oldName: 'Car', newName: 'Bus', wholeWord: true }));
  detector.observe('src/cart.ts', 'const cart = new Cart(); const car = new Car();');
  expect(detector.suggestions.map((s) => s.word)).toEqual(['cart']);
});
