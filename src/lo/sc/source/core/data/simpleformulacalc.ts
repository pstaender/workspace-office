// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/simpleformulacalc.hxx faithful
// @upstream sc/source/core/data/simpleformulacalc.cxx reduced
// ScSimpleFormulaCalculator: interprets a formula string at a position without a cell, for the
// Function Wizard's results. Reduced: no link manager is set on the interpreter (the port has no
// DDE or external links to update); a matrix result is the interpreter's svMatrix token (the port's
// ScInterpreter::Interpret does not wrap it in a ScMatrixFormulaCellToken, svMatrixCell).
import type { ScAddress } from '../../../inc/address.ts';
import { ScFormulaResult } from '../../../inc/formularesult.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { ocArrayColSep, ocArrayRowSep } from '../../../../include/formula/opcode.ts';
import { FormulaTokenArrayPlainIterator, svMatrix, svMatrixCell } from '../../../../formula/source/core/api/token.ts';
import { SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScTokenArray } from '../tool/token.ts';
import { ScCompiler } from '../tool/compiler.ts';
import { ScInterpreter } from '../tool/interpr4.ts';
import type { ScDocument } from './document.ts';

const DISPLAY_LEN = 66;

export class ScSimpleFormulaCalculator {
  private mnFormatType: SvNumFormatType = SvNumFormatType.NUMBER; // (the port's SvNumFormatType has no ALL)
  private mbCalculated = false;
  private readonly mpCode: ScTokenArray;
  private readonly maAddr: ScAddress;
  private readonly mrDoc: ScDocument;
  private readonly maResult = new ScFormulaResult();
  private readonly maGram: FormulaGrammar.Grammar;
  private mbMatrixResult = false;
  private maMatrixFormulaResult = '';
  private mbLimitString = false;
  private readonly mbMatrixFormula: boolean;

  constructor(rDoc: ScDocument, rAddr: ScAddress, rFormula: string, bMatrixFormula: boolean, eGram: FormulaGrammar.Grammar = FormulaGrammar.GRAM_DEFAULT) {
    this.maAddr = rAddr.clone();
    this.mrDoc = rDoc;
    this.maGram = eGram;
    this.mbMatrixFormula = bMatrixFormula;
    // compile already here
    const aComp = new ScCompiler(this.mrDoc, this.maAddr, null, eGram, bMatrixFormula);
    this.mpCode = aComp.CompileString(rFormula);
    if (this.mpCode.GetCodeError() === FormulaError.NONE && this.mpCode.GetLen()) aComp.CompileTokenArray();
  }

  Calculate(): void {
    if (this.mbCalculated) return;

    this.mbCalculated = true;

    const aInt = new ScInterpreter(this.mrDoc.GetFormulaCell(this.maAddr), this.mrDoc, this.maAddr, this.mpCode);
    if (this.mbMatrixFormula) aInt.AssertFormulaMatrix();

    const aIntType = aInt.Interpret();
    if (aIntType === svMatrixCell || aIntType === svMatrix) {
      const aComp = new ScCompiler(this.mrDoc, this.maAddr, null, this.maGram);
      let aStr = aComp.CreateStringFromToken(aInt.GetResultToken()!).s;

      this.mbMatrixResult = true;

      if (this.mbLimitString) {
        const cCol = ScCompiler.GetNativeSymbol(ocArrayColSep)[0];
        const cRow = ScCompiler.GetNativeSymbol(ocArrayRowSep)[0];
        const n = aStr.length;
        for (let i = DISPLAY_LEN; i < n; ++i) {
          const c = aStr[i];
          if (c === cCol || c === cRow) {
            aStr = aStr.slice(0, i + 1) + '...';
            break;
          }
        }
      }

      this.maMatrixFormulaResult = aStr;
    }
    this.mnFormatType = aInt.GetRetFormatType();
    this.maResult.SetToken(aInt.GetResultToken());
  }

  IsValue(): boolean {
    this.Calculate();

    if (this.mbMatrixResult) return false;

    return this.maResult.IsValue();
  }

  IsMatrix(): boolean {
    this.Calculate();

    return this.mbMatrixResult;
  }

  GetErrCode(): FormulaError {
    this.Calculate();

    const nErr = this.mpCode.GetCodeError();
    if (nErr !== FormulaError.NONE) return nErr;
    return this.maResult.GetResultError();
  }

  GetValue(): number {
    this.Calculate();

    if (this.mpCode.GetCodeError() === FormulaError.NONE && this.maResult.GetResultError() === FormulaError.NONE) return this.maResult.GetDouble();

    return 0.0;
  }

  GetString(): string {
    this.Calculate();

    if (this.mbMatrixResult) return this.maMatrixFormulaResult; // string not interned

    if (this.mpCode.GetCodeError() === FormulaError.NONE && this.maResult.GetResultError() === FormulaError.NONE) return this.maResult.GetString();

    return '';
  }

  GetFormatType(): SvNumFormatType { return this.mnFormatType; }

  HasColRowName(): boolean {
    return new FormulaTokenArrayPlainIterator(this.mpCode).GetNextColRowName() !== null;
  }

  GetCode(): ScTokenArray { return this.mpCode; }

  SetLimitString(bLimitString: boolean): void {
    this.mbLimitString = bLimitString;
  }
}
