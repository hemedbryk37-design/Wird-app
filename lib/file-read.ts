export function readFileBuffer(file: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result)
      else reject(new Error('FileReader لم يُرجع ArrayBuffer'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('تعذّرت القراءة عبر FileReader'))
    reader.onabort = () => reject(new Error('أُلغيت قراءة الملف'))
    reader.readAsArrayBuffer(file)
  })
}

export function readFileText(file: Blob, encoding = 'utf-8') {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('تعذّرت القراءة عبر FileReader'))
    reader.readAsText(file, encoding)
  })
}
