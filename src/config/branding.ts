const BASE_URL = import.meta.env.BASE_URL || "/";

/**
 * Single place to update the GELV INC Advertising logo photo.
 * To swap the logo in the future:
 *   1. Replace the image file at `public/logo-cutout.png`, OR
 *   2. Change `SITE_LOGO_FILE` below to your new filename (in `public/`) or an https:// image URL.
 */
export const SITE_LOGO_FILE = "logo-cutout.png";
export const SITE_LOGO_URL = SITE_LOGO_FILE.startsWith("http")
  ? SITE_LOGO_FILE
  : `${BASE_URL}${SITE_LOGO_FILE.replace(/^\/+/, "")}`;
export const SITE_LOGO_ALT = "GELV INC Advertising Logo";

export const LANDING_BACKGROUND_FILE = "assets/aistudio/image_80252f68.png";
export const LANDING_BACKGROUND_URL = LANDING_BACKGROUND_FILE.startsWith("http")
  ? LANDING_BACKGROUND_FILE
  : `${BASE_URL}${LANDING_BACKGROUND_FILE.replace(/^\/+/, "")}`;
