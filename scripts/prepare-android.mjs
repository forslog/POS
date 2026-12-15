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

// Generate Android launcher/adaptive icons from the single canonical Brico Yaïci icon.
// The repository source is 220x218; upscale it onto a square canvas for Android tooling.
const generatedAssets = path.join(root, '.generated-capacitor-assets');
fs.rmSync(generatedAssets, { recursive: true, force: true });
fs.mkdirSync(generatedAssets, { recursive: true });
try {
  await sharp(path.join(root, 'assets', 'iconbrico.png'))
    .resize(1024, 1024, { fit: 'contain', background: '#ffffff' })
    .png()
    .toFile(path.join(generatedAssets, 'logo.png'));
  execFileSync('npx', [
    'capacitor-assets', 'generate', '--android',
    '--assetPath', generatedAssets,
    '--androidProject', path.join(root, 'android'),
    '--iconBackgroundColor', '#ffffff',
  ], { cwd: root, stdio: 'inherit' });
  console.log('Android launcher and adaptive icons generated from assets/iconbrico.png');
} finally {
  fs.rmSync(generatedAssets, { recursive: true, force: true });
}
