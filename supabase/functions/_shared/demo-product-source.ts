export function isAllowedDemoProductSource(sourceUrl: string, sourceId?: string | null): boolean {
  if (/^https:\/\/(www\.)?cad-dz\.com\/produits\/plomberie\/[^?#\s]*$/i.test(sourceUrl)) return true;
  if (/^https:\/\/(www\.)?energical\.com\/fr\/produit\/[^?#\s]*$/i.test(sourceUrl)) return true;
  if (/^https:\/\/(www\.)?mbb-dz\.com\/\d{4}\/\d{2}\/[^?#\s]*\.html$/i.test(sourceUrl)) return true;

  const mbbAnchor = sourceUrl.match(/^https:\/\/(www\.)?mbb-dz\.com\/#product-([A-Z0-9-]+)$/i);
  return Boolean(
    mbbAnchor &&
    typeof sourceId === 'string' &&
    sourceId.trim().toUpperCase() === mbbAnchor[2].toUpperCase()
  );
}

export function isAllowedDemoProductImage(imageUrl: string | null | undefined): boolean {
  if (imageUrl === null || imageUrl === undefined || imageUrl === '') return true;
  return /^https:\/\/(www\.)?(?:cad-dz\.com|energical\.com|mbb-dz\.com)\//i.test(imageUrl);
}
