/** Saves `data` as a pretty-printed JSON file named after `name` (lower-case, safe characters). */
export function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\w.-]+/g, '-').toLowerCase()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
