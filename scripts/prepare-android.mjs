import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

import { calculateAndroidVersionCode, patchAndroidVersion } from './android-version.mjs';

const root = process.cwd();
const googleWebClientId = process.env.VITE_GOOGLE_WEB_CLIENT_ID?.trim();
if (!googleWebClientId) {
  throw new Error(
    'VITE_GOOGLE_WEB_CLIENT_ID manquant. Configurez le Google OAuth Web client ID dans .env.local ou dans les variables GitHub Actions avant de construire Android.',
  );
}

const javaRoot = path.join(root, 'android', 'app', 'src', 'main', 'java');

function findMainActivity(directory) {
  if (!fs.existsSync(directory)) return null;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivity(fullPath);
      if (found) return found;
    } else if (entry.name === 'MainActivity.java') {
      return fullPath;
    }
  }
  return null;
}

const activityPath = findMainActivity(javaRoot);
if (!activityPath) throw new Error('MainActivity.java introuvable. Exécutez d’abord npx cap add android.');

let source = fs.readFileSync(activityPath, 'utf8');
if (!source.includes('ModifiedMainActivityForSocialLoginPlugin')) {
  source = source.replace(
    'import com.getcapacitor.BridgeActivity;',
    `import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.Plugin;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import android.content.Intent;
import android.util.Log;`,
  );
  source = source.replace(
    'public class MainActivity extends BridgeActivity {',
    'public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {',
  );
  source = source.replace(
    /public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin \{\s*\}/,
    `public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {
    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode >= GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MIN
                && requestCode < GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MAX) {
            PluginHandle handle = getBridge().getPlugin("SocialLogin");
            if (handle == null) {
                Log.e("POS Google Auth", "SocialLogin plugin handle unavailable");
                return;
            }
            Plugin plugin = handle.getInstance();
            if (plugin instanceof SocialLoginPlugin) {
                ((SocialLoginPlugin) plugin).handleGoogleLoginIntent(requestCode, data);
            }
        }
    }

    @Override
    public void IHaveModifiedTheMainActivityForTheUseWithSocialLoginPlugin() {}
}`,
  );
  fs.writeFileSync(activityPath, source);
}
console.log(`Android Google Sign-In configured in ${activityPath}`);

const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (!fs.existsSync(gradlePath)) throw new Error('android/app/build.gradle introuvable.');
const version = (process.env.APP_VERSION || '1.0.0').replace(/^v/, '');
const versionCode = calculateAndroidVersionCode(version);
let gradle = fs.readFileSync(gradlePath, 'utf8');
gradle = patchAndroidVersion(gradle, version, versionCode);
fs.writeFileSync(gradlePath, gradle);
console.log(`Android version set to ${version} (code ${versionCode})`);

// Generate Android launcher resources directly. Do not delegate to capacitor-assets:
 // Its CLI silently returned success while ignoring the custom asset path in CI.
const iconSource = path.join(root, 'assets', 'forslog-logo.svg');
if (!fs.existsSync(iconSource)) throw new Error(`Canonical FORSLOG founder logo not found: ${iconSource}`);

const resRoot = path.join(root, 'android', 'app', 'src', 'main', 'res');
const densities = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
];

for (const [density, size] of densities) {
  const dir = path.join(resRoot, `mipmap-${density}`);
  fs.mkdirSync(dir, { recursive: true });
  const output = path.join(dir, 'ic_launcher.png');
  await sharp(iconSource)
    .resize(size, size, { fit: 'contain', background: '#ffffff' })
    .png()
    .toFile(output);
  await sharp(iconSource)
    .resize(size, size, { fit: 'contain', background: '#ffffff' })
    .png()
    .toFile(path.join(dir, 'ic_launcher_round.png'));
  if (!fs.existsSync(output) || fs.statSync(output).size < 100) {
    throw new Error(`Android launcher icon generation failed: ${output}`);
  }
}

// Android 8+ adaptive icon: transparent foreground artwork kept inside the safe zone.
const drawableDir = path.join(resRoot, 'drawable-nodpi');
const colorDir = path.join(resRoot, 'values');
const adaptiveDir = path.join(resRoot, 'mipmap-anydpi-v26');
for (const dir of [drawableDir, colorDir, adaptiveDir]) fs.mkdirSync(dir, { recursive: true });

const foregroundSize = 432;
const markSize = 288;
const mark = await sharp(iconSource)
  .resize(markSize, markSize, { fit: 'contain' })
  .png()
  .toBuffer();
await sharp({
  create: {
    width: foregroundSize,
    height: foregroundSize,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite([{ input: mark, gravity: 'centre' }])
  .png()
  .toFile(path.join(drawableDir, 'ic_launcher_foreground.png'));

fs.writeFileSync(
  path.join(colorDir, 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources><color name="ic_launcher_background">#FFFFFF</color></resources>
`,
);
const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>
`;
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher.xml'), adaptiveXml);
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher_round.xml'), adaptiveXml);

const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) throw new Error('AndroidManifest.xml introuvable.');
const manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android:icon="@mipmap/ic_launcher"')) {
  throw new Error('AndroidManifest.xml ne référence pas @mipmap/ic_launcher.');
}
for (const density of densities.map(([name]) => name)) {
  const icon = path.join(resRoot, `mipmap-${density}`, 'ic_launcher.png');
  if (!fs.existsSync(icon)) throw new Error(`Missing launcher icon resource: ${icon}`);
}
console.log('Verified Android legacy + adaptive launcher icons generated from the FORSLOG founder logo');
