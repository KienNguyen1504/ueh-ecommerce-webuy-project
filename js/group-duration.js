// Dùng chung cho bản cục bộ và Supabase để hai nơi nhận cùng số giờ.
(() => {
  const preset = document.getElementById('group-hours');
  const box = document.getElementById('custom-duration');
  const amount = box.querySelector('input');
  const unit = box.querySelector('select');
  function sync() {
    box.hidden = preset.value !== 'custom';
    amount.min = unit.value === '1' ? '12' : '1';
    amount.setCustomValidity('');
  }
  preset.addEventListener('change', sync);
  unit.addEventListener('change', sync);
  amount.addEventListener('input', sync);
  sync();
  window.readGroupHours = () => {
    sync();
    const hours = box.hidden ? Number(preset.value) : amount.valueAsNumber * Number(unit.value);
    if (!box.hidden && !amount.reportValidity()) return null;
    if (!Number.isInteger(hours) || hours < 12 || hours > 2147483647) {
      if (!box.hidden) {
        amount.setCustomValidity('Chọn số ngày hoặc giờ nguyên hợp lệ, tối thiểu 12 giờ.');
        amount.reportValidity();
      }
      return null;
    }
    return hours;
  };
})();
