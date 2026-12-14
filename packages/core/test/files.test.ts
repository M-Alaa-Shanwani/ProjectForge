import { describe, expect, it } from 'vitest';
import { FileContent } from '../src/files/fileContent.js';
import { PathFilter } from '../src/files/pathFilter.js';
import { NameMap } from '../src/naming/nameMap.js';

const map = new NameMap({ oldName: 'Contoso', newName: 'Fabrikam', oldArabicName: 'كونتوسو', newArabicName: 'فابريكام' });
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

describe('FileContent', () => {
  it('round-trips UTF-8 with BOM and CRLF byte for byte', () => {
    const original = Buffer.concat([BOM, Buffer.from('namespace Contoso;\r\n// كونتوسو — ✓\r\n', 'utf8')]);
    const content = FileContent.fromBytes(original);
    const result = map.replaceInLatin1View(content.text);

    expect(content.kind).toBe('byteText');
    expect(result.count).toBe(2);
    expect(content.encode(result.text)).toEqual(Buffer.concat([BOM, Buffer.from('namespace Fabrikam;\r\n// فابريكام — ✓\r\n', 'utf8')]));
  });

  it('writes unchanged text back as identical bytes', () => {
    const original = Buffer.from('no names here\n\tمرحبا\r\n', 'utf8');
    const content = FileContent.fromBytes(original);
    expect(content.encode(content.text)).toEqual(original);
  });

  it('keeps the UTF-16 LE BOM', () => {
    const original = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Contoso كونتوسو', 'utf16le')]);
    const content = FileContent.fromBytes(original);
    const result = map.replace(content.text);

    expect(content.kind).toBe('utf16le');
    expect(result.count).toBe(2);
    expect(content.encode(result.text)).toEqual(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Fabrikam فابريكام', 'utf16le')]));
  });

  it('round-trips UTF-16 BE', () => {
    const body = Buffer.from('Contoso', 'utf16le');
    body.swap16();
    const original = Buffer.concat([Buffer.from([0xfe, 0xff]), body]);
    const content = FileContent.fromBytes(original);

    expect(content.text).toBe('Contoso');
    expect(content.encode(content.text)).toEqual(original);
  });

  it('treats files with NUL bytes as binary', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x56, 0x65, 0x6e]);
    const content = FileContent.fromBytes(png);
    expect(content.isBinary).toBe(true);
    expect(() => content.encode('')).toThrow();
  });
});

describe('PathFilter', () => {
  it.each([
    ['node_modules', true, true],
    ['src/App/bin', true, true],
    ['src/App/Logs', true, true],
    ['build', true, true],
    ['vendor', true, true],
    ['.venv', true, true],
    ['__pycache__', true, true],
    ['src/App/binaries', true, false],
    ['src/App/Program.cs', false, false],
  ])('%s (dir=%s) excluded=%s', (path, isDirectory, excluded) => {
    expect(new PathFilter().isExcluded(path, isDirectory)).toBe(excluded);
  });

  it('applies exclude and include globs', () => {
    const filter = new PathFilter({
      exclude: ['**/wwwroot/uploads/**', '*.log', 'docs/*.html'],
      include: ['**/wwwroot/uploads/keep.txt'],
    });

    expect(filter.isExcluded('src\\Host\\wwwroot\\uploads\\a.png', false)).toBe(true);
    expect(filter.isExcluded('src\\Host\\wwwroot\\uploads\\keep.txt', false)).toBe(false);
    expect(filter.isExcluded('server.log', false)).toBe(true);
    expect(filter.isExcluded('docs/guide.html', false)).toBe(true);
    expect(filter.isExcluded('docs/sub/guide.html', false)).toBe(false);
  });
});
