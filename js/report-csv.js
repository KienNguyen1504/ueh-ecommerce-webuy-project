// Ghi UTF-8 kèm BOM để Excel nhận đúng dấu tiếng Việt.
window.WeBuyCSV = function (filename, rows) {
  const cell = v => {
    let value = String(v ?? '').replace(/[\r\n\t]/g,' ');
    if (/^\s*[=+\-@]/.test(value)) value = "'" + value;
    return '"' + value.replaceAll('"','""') + '"';
  };
  const file = new Blob(['\ufeff',rows.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a = document.createElement('a');
  a.href=URL.createObjectURL(file);
  a.download=filename+'.csv';
  a.hidden=true;
  document.body.append(a);
  try { a.click(); } finally { a.remove(); }
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
