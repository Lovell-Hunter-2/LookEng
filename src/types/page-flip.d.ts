declare module 'page-flip' {
  export type FlipCorner = 'top' | 'bottom';
  export type SizeType = 'fixed' | 'stretch';

  export interface PageFlipSettings {
    width: number;
    height: number;
    size?: SizeType;
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    maxHeight?: number;
    startPage?: number;
    drawShadow?: boolean;
    maxShadowOpacity?: number;
    flippingTime?: number;
    usePortrait?: boolean;
    autoSize?: boolean;
    showCover?: boolean;
    mobileScrollSupport?: boolean;
    swipeDistance?: number;
    clickEventForward?: boolean;
    useMouseEvents?: boolean;
    showPageCorners?: boolean;
    disableFlipByClick?: boolean;
  }

  export interface PageFlipPoint {
    x: number;
    y: number;
  }

  export interface PageFlipEvent {
    data?: unknown;
    object?: PageFlip;
  }

  export class PageFlip {
    constructor(htmlElement: HTMLElement, setting: Partial<PageFlipSettings>);
    loadFromHTML(items: NodeListOf<HTMLElement> | HTMLElement[]): void;
    updateFromHtml(items: NodeListOf<HTMLElement> | HTMLElement[]): void;
    destroy(): void;
    getCurrentPageIndex(): number;
    getPageCount(): number;
    getSettings(): PageFlipSettings;
    turnToPage(pageNum: number): void;
    turnToNextPage(): void;
    turnToPrevPage(): void;
    flipNext(corner?: FlipCorner): void;
    flipPrev(corner?: FlipCorner): void;
    startUserTouch(pos: PageFlipPoint): void;
    userMove(pos: PageFlipPoint, isTouch: boolean): void;
    userStop(pos: PageFlipPoint, isSwipe?: boolean): void;
    on(eventName: string, callback: (e: PageFlipEvent) => void): void;
  }
}
