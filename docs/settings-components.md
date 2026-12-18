# Inspector settings

Choose a control by what the user needs to do. The helpers below live in js/app.js unless marked otherwise. This is an inventory and migration guide. Only the colour strip is shared across modules today among the picker helpers listed here.

| User task | Control | Current implementation or next step |
| --- | --- | --- |
| Find related settings | Section with heading and optional divider | Standardise the markup used by layoutCard |
| Identify a setting | Labelled row | Reuse row, which links a single field to its label |
| Turn one option on or off | Checkbox | Wrap the native checkbox and row together |
| Choose among a few visual options | Segmented buttons | Reuse segmentRow for border, shape and hex edges |
| Choose from a longer list | Select | Reuse control with a select spec, preserving numeric values when needed |
| Pick a colour | Swatches and custom picker | Use MM.colourStrip from js/colours.js with a stable memory key |
| Enter a measurement | Number field with unit | Generalise mmInput for other units |
| Adjust a value visually | Slider with readout or editable number | Reuse control for ranges. Extract the linked width fields for precise input |
| Return to a baseline | Reset to default | Share defaultSlider behaviour where a default exists |
| Name or describe something | Text field or multiline input | Standardise commit and cancellation for text edits |
| Run a command or activate a tool | Button or pressed tool button | Keep commands separate from saved values. Label space uses segmentRow actions |
| Understand a restriction | Hint or validation message | Associate the message with its field and explain how to fix invalid input |

## Adding a setting

For a simple property, start with row and control. For visual choices, supply a selected value and a list of values, accessible names and trusted SVG paths. The panel owns document changes, redraws and undo.

```js
box.append(segmentRow('Shape', shape, choices, {
  commit: value => layoutEdit(layout => { layout.border.shape = value; }),
}));
```

For hover previews provide preview(owner, value), cancel(owner) and beforeCommit to clear the temporary preview. A preview must leave the saved document untouched. Clicking the selected value should add no undo entry. A committed change should undo in one step.

## Next migration

Extract the border width slider and number field together. Check typing, dragging, cancellation, keyboard changes and undo. Keep min, step and units in one place. Then move helpers used by multiple panels into a shared module, starting with rows and numeric inputs. Keep conditional visibility in the panel, such as hiding width and colour when the border is off.
