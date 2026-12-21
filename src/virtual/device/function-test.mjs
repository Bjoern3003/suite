export const FUNCTION_TEST_INDEX = 158;
export const FUNCTION_TEST_PID = { ECHO: 3, FIXED: 4, ERROR: 5 };
export const FUNCTION_TEST_FIXED = [0x12, 0x34];
export const FUNCTION_TEST_ERROR_CODE = 0x05;
const TOO_LONG = 0xf8;

export function createFunctionTest({ maxApdu }) {
  const R = (bytes) => ({ replies: [{ apci: 0x2c9, bytes }] });
  function serve(isCommand, a) {
    if (a[1] !== FUNCTION_TEST_INDEX) return null;
    const head = [a[1], a[2] ?? 0];
    switch (a[2]) {
      case FUNCTION_TEST_PID.ECHO: {
        const data = [...a.subarray(3)];
        const limit = typeof maxApdu === 'function' ? maxApdu() : maxApdu;
        return R(head.length + 1 + data.length + 1 > limit ? [...head, TOO_LONG] : [...head, 0x00, ...data]);
      }
      case FUNCTION_TEST_PID.FIXED: return R([...head, 0x00, ...FUNCTION_TEST_FIXED]);
      case FUNCTION_TEST_PID.ERROR: return R([...head, FUNCTION_TEST_ERROR_CODE]);
      default: return R(head);
    }
  }
  return { serve };
}
