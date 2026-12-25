const AVATAR_SIZE = 256;

/**
 * Reads an image File selected from the user's gallery, center-crops it to a square,
 * and scales it to 256x256 JPEG/PNG so it renders crisply in round avatars without
 * exceeding localStorage quota.
 */
export function loadAndResizeAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('Empty image data.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const minSide = Math.max(1, Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height));
        const sx = Math.max(0, Math.floor(((img.naturalWidth || img.width) - minSide) / 2));
        const sy = Math.max(0, Math.floor(((img.naturalHeight || img.height) - minSide) / 2));

        const canvas = document.createElement('canvas');
        canvas.width = AVATAR_SIZE;
        canvas.height = AVATAR_SIZE;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}
