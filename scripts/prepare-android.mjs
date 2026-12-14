import fs from 'node:fs';
import path from 'node:path';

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
const stableVersion = version.split('-')[0];
const [major, minor, patch] = stableVersion.split('.').map(Number);
if (![major, minor, patch].every(Number.isInteger)) throw new Error(`Version Android invalide : ${version}`);
const calculatedVersionCode = major * 1_000_000 + minor * 1_000 + patch;
const versionCode = process.env.ANDROID_VERSION_CODE ? Number(process.env.ANDROID_VERSION_CODE) : calculatedVersionCode;
if (versionCode < 1 || versionCode > 2_100_000_000) throw new Error(`versionCode Android hors limite : ${versionCode}`);
let gradle = fs.readFileSync(gradlePath, 'utf8');
gradle = gradle.replace(/versionCode\s*(?:=\s*)?\\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s*(?:=\s*)?"[^"]+"/, `versionName "${version}"`);
if (!gradle.includes(`versionName "${version}"`)) throw new Error('Impossible de configurer versionName dans build.gradle.');
fs.writeFileSync(gradlePath, gradle);
console.log(`Android version set to ${version} (code ${versionCode})`);
