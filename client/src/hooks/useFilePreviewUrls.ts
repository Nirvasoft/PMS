import { useEffect, useState } from 'react';

/**
 * Creates and revokes `blob:` preview URLs for an array of File objects.
 * Re-runs only when the `files` array reference changes, and revokes all URLs
 * on change or unmount to avoid memory leaks and thumbnail flicker.
 */
export function useFilePreviewUrls(files: File[]): string[] {
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    const created = files.map((file) => URL.createObjectURL(file));
    setUrls(created);
    return () => {
      for (const url of created) {
        URL.revokeObjectURL(url);
      }
    };
  }, [files]);

  return urls;
}
