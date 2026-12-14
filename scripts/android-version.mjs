export function patchAndroidVersion(gradle, version, versionCode) {
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000) {
    throw new Error('versionCode Android hors limite : ' + versionCode);
  }

  const codePattern = /(\bversionCode\s*(?:=\s*)?)\d+\b/;
  const namePattern = /(\bversionName\s*(?:=\s*)?)"[^"]*"/;

  if (!codePattern.test(gradle)) {
    throw new Error('Déclaration versionCode introuvable dans android/app/build.gradle.');
  }
  if (!namePattern.test(gradle)) {
    throw new Error('Déclaration versionName introuvable dans android/app/build.gradle.');
  }

  const updated = gradle
    .replace(codePattern, (_match, prefix) => prefix + versionCode)
    .replace(namePattern, (_match, prefix) => prefix + '"' + version + '"');

  const codeCheck = new RegExp('\\bversionCode\\s*(?:=\\s*)?' + versionCode + '\\b');
  const nameMatch = updated.match(namePattern);
  if (!codeCheck.test(updated) || !nameMatch || !nameMatch[0].endsWith('"' + version + '"')) {
    throw new Error('La version Android n’a pas été appliquée intégralement dans build.gradle.');
  }

  return updated;
}
