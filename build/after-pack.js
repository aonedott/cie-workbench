'use strict';
/* Gives the Windows program its own icon and name. Done here rather than by
   electron-builder so the build also works on a Mac. */
const fs = require('fs');
const path = require('path');

exports.default = async function (context) {
  if (context.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const info = context.packager.appInfo;
  const file = path.join(context.appOutDir, info.productFilename + '.exe');
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(file));
  const res = ResEdit.NtExecutableResource.from(exe);

  const icon = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'icon.ico')));
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries, group.id, group.lang, icon.icons.map(i => i.data));

  const v = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  const [major, minor, patch] = info.version.split('.').map(Number);
  v.setFileVersion(major, minor, patch, 0);
  v.setProductVersion(major, minor, patch, 0);
  for (const lang of v.getAvailableLanguages()) {
    v.setStringValues(lang, {
      ProductName: info.productName,
      FileDescription: info.productName,
      CompanyName: '',
      LegalCopyright: 'GPL-3.0-or-later',
      InternalName: info.productName,
      OriginalFilename: info.productFilename + '.exe'
    });
  }
  v.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(file, Buffer.from(exe.generate()));
};
