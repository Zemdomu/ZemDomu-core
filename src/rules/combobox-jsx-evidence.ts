import type { Binding, NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { isKnownNativeTag } from "../element-evidence";

type Props = Map<string, t.Node>;
type ElementPath = NodePath<t.JSXElement>;
type PopupId = Binding | string;
const popupRoles = new Set(["listbox", "tree", "grid", "dialog"]);
const relevantProps = new Set(["role", "aria-expanded", "aria-controls", "aria-owns", "is"]);

function objectProperties(node: t.Node | null | undefined, path: NodePath): Props | undefined {
  let initializer: NodePath | undefined;
  if (t.isIdentifier(node)) {
    const binding = path.scope.getBinding(node.name);
    if (!binding?.constant || binding.kind !== "const" || !binding.path.isVariableDeclarator()) return;
    // Exclude direct mutation, aliasing, and calls that can mutate the object.
    if (binding.referencePaths.some(ref => !ref.parentPath?.isJSXSpreadAttribute()
      && !ref.parentPath?.isJSXExpressionContainer() && !ref.parentPath?.isObjectProperty())) return;
    initializer = binding.path;
    node = binding.path.node.init;
  }
  if (!t.isObjectExpression(node)) return;
  const props: Props = new Map();
  for (const property of node.properties) {
    if (!t.isObjectProperty(property) || property.computed) return;
    const key = t.isIdentifier(property.key) ? property.key.name
      : t.isStringLiteral(property.key) ? property.key.value : undefined;
    if (key === undefined) return;
    if (initializer && t.isIdentifier(property.value)
      && (key === "id" || relevantProps.has(key))
      && initializer.scope.getBinding(property.value.name) !== path.scope.getBinding(property.value.name)) return;
    props.set(key, property.value);
  }
  return props;
}

function jsxProps(path: ElementPath): Props | undefined {
  const props: Props = new Map();
  for (const attribute of path.node.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attribute)) {
      const spread = objectProperties(attribute.argument, path);
      if (!spread) return;
      for (const [key, value] of spread) props.set(key, value);
    } else if (t.isJSXIdentifier(attribute.name)) {
      props.set(attribute.name.name, t.isJSXExpressionContainer(attribute.value)
        ? attribute.value.expression : attribute.value ?? t.booleanLiteral(true));
    }
  }
  return props;
}

function roleOf(props: Props): string | undefined {
  const role = props.get("role");
  return t.isStringLiteral(role) ? role.value.trim().split(/[\t\n\f\r ]+/, 1)[0] : undefined;
}

function isIntrinsic(path: ElementPath): boolean {
  return t.isJSXIdentifier(path.node.openingElement.name)
    && isKnownNativeTag(path.node.openingElement.name.name);
}

function stableBinding(node: t.Node | undefined, path: NodePath): Binding | undefined {
  if (!t.isIdentifier(node)) return;
  const binding = path.scope.getBinding(node.name);
  return binding?.constant ? binding : undefined;
}

function popupId(node: t.Node | undefined, path: NodePath): PopupId | undefined {
  if (t.isStringLiteral(node)) return /^[^\s]+$/.test(node.value) ? node.value : undefined;
  return stableBinding(node, path);
}

function boundValue(node: t.Node | undefined, path: NodePath): t.Node | null | undefined {
  const binding = stableBinding(node, path);
  return binding?.path.isVariableDeclarator() ? binding.path.node.init : node;
}

interface RenderPath {
  root: NodePath;
  gates: Map<t.Node, boolean>;
  state: Map<Binding, boolean>;
}

function addGate(context: RenderPath, path: NodePath, node: t.Node, truth: boolean): boolean {
  const value = boundValue(node, path);
  if (t.isBooleanLiteral(value)) return value.value === truth;
  if (t.isUnaryExpression(node, { operator: "!" })) return addGate(context, path, node.argument, !truth);
  if (truth && t.isLogicalExpression(node, { operator: "&&" })) {
    return addGate(context, path, node.left, true) && addGate(context, path, node.right, true);
  }
  const binding = stableBinding(node, path);
  if (binding) {
    if (context.state.has(binding) && context.state.get(binding) !== truth) return false;
    context.state.set(binding, truth);
  }
  context.gates.set(node, truth);
  return true;
}

// Follow only JSX that flows into a return, with no callbacks or JSX props in between.
function renderPath(path: ElementPath): RenderPath | undefined {
  const context: RenderPath = { root: path, gates: new Map(), state: new Map() };
  let child: NodePath = path;
  for (let parent = child.parentPath; parent; child = parent, parent = child.parentPath) {
    if (parent.isReturnStatement() || (parent.isArrowFunctionExpression() && child.key === "body")) {
      context.root = child;
      return context;
    }
    if (parent.isLogicalExpression({ operator: "&&" }) && child.key === "right") {
      if (!addGate(context, parent, parent.node.left, true)) return;
    } else if (parent.isConditionalExpression() && (child.key === "consequent" || child.key === "alternate")) {
      if (!addGate(context, parent, parent.node.test, child.key === "consequent")) return;
    } else if (!parent.isJSXElement() && !parent.isJSXFragment() && !parent.isJSXExpressionContainer()) {
      return;
    }
  }
}

function localComponent(path: ElementPath): NodePath<t.FunctionDeclaration> | undefined {
  const name = path.node.openingElement.name;
  if (!t.isJSXIdentifier(name)) return;
  const binding = path.scope.getBinding(name.name);
  return binding?.constant && binding.path.isFunctionDeclaration() ? binding.path : undefined;
}

function componentProp(component: NodePath<t.FunctionDeclaration>, name: string): Binding | undefined {
  const param = component.node.params[0];
  if (!t.isObjectPattern(param)) return;
  const property = param.properties.find(prop => t.isObjectProperty(prop) && !prop.computed
    && (t.isIdentifier(prop.key, { name }) || t.isStringLiteral(prop.key, { value: name })));
  return t.isObjectProperty(property) && t.isIdentifier(property.value)
    ? component.scope.getBinding(property.value.name) : undefined;
}

function enclosingElement(path: NodePath): ElementPath | undefined {
  const element = path.parentPath?.parentPath;
  return element?.isJSXElement() ? element : undefined;
}

function mayOverrideComboboxProps(node: t.Expression, path: ElementPath): boolean {
  if (t.isLogicalExpression(node, { operator: "&&" })) return mayOverrideComboboxProps(node.right, path);
  if (t.isObjectExpression(node)) {
    return node.properties.some(property => {
      if (t.isSpreadElement(property)) return mayOverrideComboboxProps(property.argument, path);
      if (property.computed) return true;
      const key = t.isIdentifier(property.key) ? property.key.name
        : t.isStringLiteral(property.key) ? property.key.value : undefined;
      return key === undefined || relevantProps.has(key);
    });
  }
  const props = objectProperties(node, path);
  return !props || [...relevantProps].some(key => props.has(key));
}

function hasForwardingPath(component: NodePath<t.FunctionDeclaration>, name: string): boolean {
  const binding = componentProp(component, name);
  return binding?.constant === true && binding.referencePaths.some(ref => {
    const spread = ref.parentPath;
    if (!spread?.isJSXSpreadAttribute()) return false;
    const element = enclosingElement(spread);
    if (!element || element.getFunctionParent() !== component || !renderPath(element)) return false;
    const attributes = element.node.openingElement.attributes;
    for (const later of attributes.slice(attributes.indexOf(spread.node) + 1)) {
      if (t.isJSXAttribute(later)) {
        if (t.isJSXIdentifier(later.name) && relevantProps.has(later.name.name)) return false;
      } else {
        if (mayOverrideComboboxProps(later.argument, element)) return false;
      }
    }
    return true;
  });
}

function comboboxProps(path: ElementPath): Props | undefined {
  const props = jsxProps(path);
  if (!props) return;
  if (isIntrinsic(path)) return props;
  const component = localComponent(path);
  if (!component) return;
  for (const [name, value] of props) {
    const forwarded = objectProperties(value, path);
    if (forwarded && roleOf(forwarded) === "combobox" && hasForwardingPath(component, name)) return forwarded;
  }
}

function popupHasId(path: ElementPath, props: Props, id: PopupId): boolean {
  return isIntrinsic(path) && popupRoles.has(roleOf(props) ?? "")
    && popupId(props.get("id"), path) === id
    && !isConcealed(props)
    && !path.findParent(parent => parent.isJSXElement() && isConcealed(jsxProps(parent)));
}

function isConcealed(props: Props | undefined): boolean {
  if (!props) return false;
  const ariaHidden = props.get("aria-hidden");
  return ["hidden", "inert"].some(name => props.has(name)
    && !t.isBooleanLiteral(props.get(name), { value: false }) && !t.isNullLiteral(props.get(name)))
    || t.isStringLiteral(ariaHidden, { value: "true" }) || t.isBooleanLiteral(ariaHidden, { value: true });
}

function rendersPopup(component: NodePath<t.FunctionDeclaration>, name: string): boolean {
  const id = componentProp(component, name);
  if (!id?.constant) return false;
  // Match a native popup whose id is supplied by this prop, directly or via a props spread.
  let found = false;
  component.traverse({
    JSXElement(path) {
      if (found || path.getFunctionParent() !== component || !isIntrinsic(path)) return;
      const props = jsxProps(path);
      if (props && popupHasId(path, props, id) && renderPath(path)) {
        found = true;
      }
    },
  });
  return found;
}

function hasGuardedPopup(path: ElementPath, control: RenderPath, open: Binding, owns: PopupId): boolean {
  let found = false;
  const inspect = (popup: ElementPath) => {
    if (found || popup.node === path.node) return;
    const context = renderPath(popup);
    if (!context || context.root.node !== control.root.node || context.state.get(open) !== true) return;
    if ([...control.gates].some(([gate, truth]) => context.gates.get(gate) !== truth)) return;
    const props = jsxProps(popup);
    if (!props) return;
    if (isIntrinsic(popup)) {
      found = popupHasId(popup, props, owns);
    } else {
      const component = localComponent(popup);
      if (component) {
        found = [...props].some(([name, value]) => popupId(value, popup) === owns
          && rendersPopup(component, name));
      }
    }
  };
  control.root.traverse({ JSXElement: inspect });
  return found;
}

export function jsxComboboxNeedsAriaControls(path: ElementPath): boolean {
  const props = comboboxProps(path);
  if (!props || roleOf(props) !== "combobox" || props.has("is")) return false;
  const expanded = props.get("aria-expanded");
  const open = stableBinding(expanded, path);
  let controls = props.get("aria-controls");
  if (open && t.isConditionalExpression(controls) && stableBinding(controls.test, path) === open) {
    controls = controls.consequent;
  }
  if (controls && !t.isNullLiteral(controls)
    && !(t.isIdentifier(controls, { name: "undefined" }) && !path.scope.hasBinding("undefined", { noGlobals: true }))) return false;
  const value = boundValue(expanded, path);
  if (t.isStringLiteral(value)) return value.value === "true";
  if (t.isBooleanLiteral(value)) return value.value;
  if (!open) return false;
  const context = renderPath(path);
  if (!context || context.state.get(open) === false) return false;
  if (context.state.get(open) === true) return true;
  const owns = popupId(props.get("aria-owns"), path);
  return !!owns && hasGuardedPopup(path, context, open, owns);
}

export { boundValue as boundJsxValue, renderPath as jsxRenderPath, stableBinding as stableJsxBinding };
