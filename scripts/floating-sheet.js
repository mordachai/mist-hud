/** Constrain compact Mist cards using the rendered strip's size. */
export const CompactSheetPositionMixin = Base => class extends Base {
  _updatePosition(position) {
    const element = this.element;
    if (!element?.classList.contains("minimized")) return super._updatePosition(position);

    // Foundry's drag bounds use the requested dimensions, which still describe
    // the expanded sheet. Give it the unscaled strip size for the bounds check.
    const resolved = super._updatePosition({
      ...position,
      width: element.offsetWidth,
      height: element.offsetHeight,
    });
    return { ...resolved, width: position.width, height: position.height };
  }
};
