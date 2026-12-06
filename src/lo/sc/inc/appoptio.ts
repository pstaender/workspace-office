// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/appoptio.hxx reduced
// @upstream sc/source/core/tool/appoptio.cxx reduced
// ScAppOptions: the application options Calc's views use, reduced to the status bar functions,
// AutoInput and the Function Wizard's last used and favourite functions. The metric, zoom
// defaults, change tracking colours, link mode and the configuration items are left out; the web
// shell keeps the options in the browser. The favourites are an array (a std::unordered_set
// upstream), so that the options stay JSON.
import { ocAverage, ocIf, ocMax, ocMin, ocSum } from '../../include/formula/opcode.ts';

export class ScAppOptions {
  /** A bit set of ScSubTotalFunc: SCLAYOUTOPT_STATUSBARMULTI_DEFAULTVAL, Sum and Average. */
  private nStatusFunc = 514;
  private bAutoComplete = true;
  private pLRUList: number[] = [ocSum, ocAverage, ocMin, ocMax, ocIf]; // sensible initialization
  private sFavouritesList: number[] = [];

  clone(): ScAppOptions { return Object.assign(new ScAppOptions(), this); }
  SetStatusFunc(nNew: number): void { this.nStatusFunc = nNew; }
  GetStatusFunc(): number { return this.nStatusFunc; }
  SetAutoComplete(bNew: boolean): void { this.bAutoComplete = bNew; }
  GetAutoComplete(): boolean { return this.bAutoComplete; }
  SetLRUFuncList(pList: readonly number[]): void { this.pLRUList = [...pList]; }
  GetLRUFuncListCount(): number { return this.pLRUList.length; }
  GetLRUFuncList(): readonly number[] { return this.pLRUList; }
  SetFavouritesList(rFavouritesList: Iterable<number>): void { this.sFavouritesList = [...new Set(rFavouritesList)]; }
  GetFavouritesList(): ReadonlySet<number> { return new Set(this.sFavouritesList); }
}
