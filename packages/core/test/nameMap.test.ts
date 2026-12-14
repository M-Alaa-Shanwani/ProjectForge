import { describe, expect, it } from 'vitest';
import { NameMap, toLatin1View } from '../src/naming/nameMap.js';
import { splitWords } from '../src/naming/nameForms.js';

describe('NameMap', () => {
  it.each([
    ['namespace Org.Contoso;', 'namespace Org.Fabrikam;'],
    ['public class contosoDbContext', 'public class fabrikamDbContext'],
    ['/* CONTOSO - Footer */', '/* FABRIKAM - Footer */'],
    ['Database=Contosodb;', 'Database=Fabrikamdb;'],
    ['https://contoso.old-example.com', 'https://fabrikam.old-example.com'],
    ['CoNtOsO', 'Fabrikam'],
  ])('replaces every case form: %s', (input, expected) => {
    const result = new NameMap({ oldName: 'Contoso', newName: 'Fabrikam' }).replace(input);
    expect(result).toEqual({ text: expected, count: 1 });
  });

  it('applies the same case rules to aliases', () => {
    const map = new NameMap({ oldName: 'Contoso', newName: 'Fabrikam', aliases: ['Contaso'] });
    expect(map.replace('contaso.css CONTASO Contaso')).toEqual({ text: 'fabrikam.css FABRIKAM Fabrikam', count: 3 });
  });

  it('never rematches the new name (single pass)', () => {
    const map = new NameMap({ oldName: 'Shop', newName: 'ShopPro' });
    expect(map.replace('Shop shop SHOP')).toEqual({ text: 'ShopPro shoppro SHOPPRO', count: 3 });
  });

  it('turns a lowercase match into camelCase only before an uppercase letter', () => {
    const map = new NameMap({ oldName: 'Shop', newName: 'ShopPro' });
    expect(map.replace('shopService https://shop.com shopdb').text).toBe('shopProService https://shoppro.com shopprodb');
  });

  it('covers separator forms of multi-word names', () => {
    const map = new NameMap({ oldName: 'MyShop', newName: 'NovaStore' });
    const input = 'MyShop myShop my-shop my_shop MY_SHOP my.shop My Shop myshop MYSHOP';
    const expected = 'NovaStore novaStore nova-store nova_store NOVA_STORE nova.store Nova Store novastore NOVASTORE';
    expect(map.replace(input)).toEqual({ text: expected, count: 9 });
  });

  it('replaces Arabic ordinally in unicode and latin1 views', () => {
    const map = new NameMap({ oldName: 'Contoso', newName: 'Fabrikam', oldArabicName: 'كونتوسو', newArabicName: 'فابريكام' });

    expect(map.replace('جميع الحقوق محفوظة كونتوسو')).toEqual({ text: 'جميع الحقوق محفوظة فابريكام', count: 1 });
    expect(map.replaceInLatin1View(toLatin1View('© 2026 كونتوسو | Contoso'))).toEqual({
      text: toLatin1View('© 2026 فابريكام | Fabrikam'),
      count: 2,
    });
  });

  it('leaves compound identifiers alone in whole-word mode', () => {
    const map = new NameMap({ oldName: 'App', newName: 'Store', wholeWord: true });
    expect(map.replace('App AppService MyApp app')).toEqual({ text: 'Store AppService MyApp store', count: 2 });
    const carMap = new NameMap({ oldName: 'Car', newName: 'Bus', wholeWord: true });
    expect(carMap.replace('Car Cart carCard car_id').text).toBe('Bus Cart carCard car_id');
  });

  it('records partial matches when a short name replaces inside another word', () => {
    const map = new NameMap({ oldName: 'Car', newName: 'Bus', wholeWord: false });
    expect(map.replace('const cart = new Car();').text).toBe('const bust = new Bus();');
    expect(map.partialMatches.get('cart')).toBe(1);
  });

  it('preserves uppercase on non-underscore separator forms', () => {
    const map = new NameMap({ oldName: 'MyShop', newName: 'NovaStore' });
    expect(map.replace('MY-SHOP').text).toBe('NOVA-STORE');
  });

  it('maps kebab-case oldName from package.json without turning kebab into PascalCase', () => {
    const map = new NameMap({ oldName: 'car-shop', newName: 'BikeStore' });
    expect(map.replace('car-shop CarShop carShop CAR_SHOP')).toEqual({
      text: 'bike-store BikeStore bikeStore BIKE_STORE',
      count: 4,
    });
  });

  it('maps each path segment and keeps separators', () => {
    const map = new NameMap({ oldName: 'Contoso', newName: 'Fabrikam' });
    expect(map.mapPath('src\\Contoso.Domain\\ContosoConsts.cs')).toEqual({ text: 'src\\Fabrikam.Domain\\FabrikamConsts.cs', count: 2 });
    expect(map.mapPath('proxy/org/contoso/orders').text).toBe('proxy/org/fabrikam/orders');
  });
});

describe('splitWords', () => {
  it.each([
    ['ProjectForge', ['Project', 'Forge']],
    ['project-forge', ['project', 'forge']],
    ['XMLParser', ['XML', 'Parser']],
    ['Contoso', ['Contoso']],
    ['Store2Go', ['Store', '2', 'Go']],
  ])('%s', (name, expected) => expect(splitWords(name)).toEqual(expected));
});
