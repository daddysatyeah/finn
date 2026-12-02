export type User = { id: string; fullName: string; department: string };
export type Photo = { file: File; preview: string };
export type FoundItem = {
  id: string; itemName: string; description: string; foundAt: string;
  collectionLocation: string; createdAt: string; photos: string[];
};
export type Report = {
  id: string; kind: 'lost' | 'found'; itemName: string; description: string;
  location: string; collectionLocation: string | null; status: string;
  createdAt: string; aiProvider: 'gemini' | 'basic'; photos: string[];
};
export type Notification = {
  id: string; provider: 'gemini' | 'basic'; score: number; explanation: string;
  createdAt: string; readAt: string | null; item: FoundItem;
};

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, credentials: 'include' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data as T;
}

export async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot process that image.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Could not process that image. Try a JPG or PNG.');
  if (blob.size > 1024 * 1024) throw new Error('The optimized photo is over 1 MB. Choose a smaller photo.');
  const safeName = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'item-photo';
  return new File([blob], `${safeName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
}
