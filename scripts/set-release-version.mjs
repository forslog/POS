import fs from 'node:fs';

const rawVersion = process.env.APP_VERSION;
if (!rawVersion) throw new Error('APP_VERSION is required.');
const version = rawVersion.replace(/^v/, '');
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`Invalid release version: ${rawVersion}`);
}

const packageFiles = ['package.json', 'apps/desktop-react-native/package.json'];
for (const file of packageFiles) {
  if (!fs.existsSync(file)) continue;
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  pkg.version = version;
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
}

const cargoFiles = [
  'apps/store-server/Cargo.toml',
  'crates/pos-core/Cargo.toml',
  'crates/pos-signage/Cargo.toml',
];
for (const file of cargoFiles) {
  if (!fs.existsSync(file)) continue;
  const cargo = fs
    .readFileSync(file, 'utf8')
    .replace(/^version = ".*"$/m, `version = "${version}"`);
  fs.writeFileSync(file, cargo);
}

const csproj = 'apps/signage-player/SignagePlayer.csproj';
if (fs.existsSync(csproj)) {
  const numericVersion = version.split('-')[0];
  let xml = fs.readFileSync(csproj, 'utf8');
  if (/<Version>.*<\/Version>/.test(xml)) {
    xml = xml.replace(/<Version>.*<\/Version>/, `<Version>${numericVersion}</Version>`);
  } else {
    xml = xml.replace(
      /<\/PropertyGroup>/,
      `    <Version>${numericVersion}</Version>\n  </PropertyGroup>`,
    );
  }
  fs.writeFileSync(csproj, xml);
}

const winuiCsproj = 'apps/desktop-winui/ForslogPOS.Desktop.csproj';
if (fs.existsSync(winuiCsproj)) {
  const numericVersion = version.split('-')[0];
  const assemblyVersion = `${numericVersion}.0`;
  let xml = fs.readFileSync(winuiCsproj, 'utf8');
  const setTag = (tag, value) => {
    const regex = new RegExp(`<${tag}>.*?</${tag}>`);
    if (regex.test(xml)) {
      xml = xml.replace(regex, `<${tag}>${value}</${tag}>`);
    } else {
      xml = xml.replace(/<\/PropertyGroup>/, `    <${tag}>${value}</${tag}>\n  </PropertyGroup>`);
    }
  };
  setTag('Version', version);
  setTag('InformationalVersion', version);
  setTag('AssemblyVersion', assemblyVersion);
  setTag('FileVersion', assemblyVersion);
  fs.writeFileSync(winuiCsproj, xml);
}

console.log(`Release version set to ${version}`);
