/**
 * Money for one sale line, in whole paisa/cents so there are no float errors.
 * Must give the same numbers as backend/src/shared/pricing.ts (a test checks this).
 */
export function priceLine(line: {
  quantity: number
  unitPrice: number
  discount?: number
  rate: number
  inclusive: boolean
}): { net: number; tax: number; total: number } {
  const divRound = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b))
  const amount =
    divRound(Math.round(line.unitPrice * 100) * Math.round(line.quantity * 10000), 10000) -
    Math.round((line.discount ?? 0) * 100)
  const rate = Math.round(line.rate * 100) // hundredths of a percent
  if (line.inclusive) {
    const net = divRound(amount * 10000, 10000 + rate)
    return { net: net / 100, tax: (amount - net) / 100, total: amount / 100 }
  }
  const tax = divRound(amount * rate, 10000)
  return { net: amount / 100, tax: tax / 100, total: (amount + tax) / 100 }
}

/** Adds money without float dust: 0.1 + 0.2 is 0.3 */
export const sumMoney = (values: number[]) =>
  values.reduce((total, v) => total + Math.round(v * 100), 0) / 100
