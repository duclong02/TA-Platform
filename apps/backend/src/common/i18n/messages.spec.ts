// T-005: every ErrorCode and FailedReasonCode of the contract has a Vietnamese and an English text.
import { createValidator } from '@tahub/contracts/validator';
import { contractEnum } from '../../testing/contract.js';
import { ERROR_MESSAGES, FAILED_REASON_MESSAGES, type Message } from './messages.js';

const hasVietnamese = (s: string) =>
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(s);

function checkCatalogue(name: string, enumValues: string[], catalogue: Record<string, Message>) {
  describe(name, () => {
    it('covers exactly the contract values', () => {
      expect(Object.keys(catalogue).sort()).toEqual([...enumValues].sort());
    });
    it.each(enumValues.map((c) => [c]))('%s has both languages', (code) => {
      const m = catalogue[code]!;
      expect(m.vi.trim().length).toBeGreaterThan(0);
      expect(m.en.trim().length).toBeGreaterThan(0);
      expect(m.vi).not.toEqual(m.en);
      expect(hasVietnamese(m.vi)).toBe(true);
    });
  });
}

checkCatalogue('ErrorCode', contractEnum('ErrorCode'), ERROR_MESSAGES);
checkCatalogue('FailedReasonCode', contractEnum('FailedReasonCode'), FAILED_REASON_MESSAGES);

it('FailedReason objects built from the catalogue match the contract schema', () => {
  const validate = createValidator().schema('FailedReason');
  for (const [code, m] of Object.entries(FAILED_REASON_MESSAGES)) {
    expect(validate({ code, message_vi: m.vi, message_en: m.en })).toBe(true);
  }
});
