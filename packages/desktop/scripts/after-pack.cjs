// Icon and version details of the exe. electron-builder's own step (signAndEditExecutable) needs the
// winCodeSign download, which cannot be unpacked on Windows without the symbolic-link privilege.
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const ResEdit = require('resedit');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const { appInfo, platformSpecificBuildOptions } = context.packager;
  const exeName = `${platformSpecificBuildOptions.executableName ?? appInfo.productFilename}.exe`;
  const file = join(context.appOutDir, exeName);
  const exe = ResEdit.NtExecutable.from(readFileSync(file));
  const res = ResEdit.NtExecutableResource.from(exe);

  const icon = ResEdit.Data.IconFile.from(readFileSync(join(__dirname, '..', 'resources', 'icon.ico')));
  for (const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
  }
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  const [major, minor, patch] = appInfo.version.split('.').map(Number);
  info.setFileVersion(major, minor, patch, 0);
  info.setProductVersion(major, minor, patch, 0);
  for (const lang of info.getAllLanguagesForStringValues()) {
    info.setStringValues(lang, {
      ProductName: appInfo.productName,
      FileDescription: appInfo.productName,
      CompanyName: 'ProjectForge',
      LegalCopyright: appInfo.copyright,
      OriginalFilename: exeName,
      InternalName: appInfo.productName,
    });
  }
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(file, Buffer.from(exe.generate()));
};
