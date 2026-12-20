export function download(blob: Blob,name: string) {
  const link=document.createElement('a');
  const address=URL.createObjectURL(blob);
  link.download=name.replace(/[\\/:*?"<>|]/g,'-');
  link.href=address;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser may consume the URL after the click handler returns.
  setTimeout(()=>URL.revokeObjectURL(address),30000);
}
