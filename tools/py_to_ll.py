#!/usr/bin/env python3
"""
Static Python-subset AST -> LLVM IR (.ll) compiler.

SECURITY: Never executes, imports, or evaluates user Python code.
Only uses Python's stdlib `ast.parse` to translate a typed numeric/boolean
subset of Python into valid LLVM 21 textual IR (opaque pointers).

Supported subset:
  - Function definitions: def name(a: int, b: int) -> int:
    (untyped params/returns default to i64 with a warning)
  - Types: int (i64), bool (i1), float (double)
  - Statements: Assign, AnnAssign, AugAssign, If/Elif/Else, While,
    For i in range(n | start, stop | start, stop, step), Return, Pass
  - Expressions: int/float/bool literals, names, arithmetic/bitwise ops,
    unary (-, +, ~, not), comparisons, boolean (and/or), ternary,
    calls to functions defined in the same module
"""

from __future__ import annotations

import argparse
import ast
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple


class CompileError(Exception):
    def __init__(self, msg: str, lineno: int = 0):
        super().__init__(f"Line {lineno}: {msg}" if lineno else msg)
        self.lineno = lineno


def map_type(node: Optional[ast.expr], warnings: List[str], lineno: int, ctx: str) -> str:
    if node is None:
        warnings.append(f"Line {lineno}: missing type annotation for {ctx}; defaulting to int (i64).")
        return "i64"
    if isinstance(node, ast.Name):
        if node.id == "int":
            return "i64"
        if node.id == "bool":
            return "i1"
        if node.id == "float":
            return "double"
        raise CompileError(f"Unsupported type annotation '{node.id}' (supported: int, bool, float).", lineno)
    raise CompileError(f"Unsupported type annotation expression for {ctx}.", lineno)


@dataclass
class FunctionEmitter:
    name: str
    ret_type: str
    params: List[Tuple[str, str]]
    fn_sigs: Dict[str, Tuple[str, List[str]]]
    warnings: List[str] = field(default_factory=list)

    lines: List[str] = field(default_factory=list)
    allocas: List[str] = field(default_factory=list)
    vars: Dict[str, Tuple[str, str]] = field(default_factory=dict)  # name -> (ptr, llvm_type)
    tmp_counter: int = 0
    lbl_counter: int = 0
    terminated: bool = False

    def next_tmp(self, prefix: str = "t") -> str:
        self.tmp_counter += 1
        return f"%{prefix}{self.tmp_counter}"

    def next_lbl(self, prefix: str = "bb") -> str:
        self.lbl_counter += 1
        return f"{prefix}.{self.lbl_counter}"

    def emit(self, line: str) -> None:
        self.lines.append(f"  {line}")

    def label(self, name: str) -> None:
        self.lines.append(f"{name}:")
        self.terminated = False

    def ensure_var(self, name: str, ty: str, lineno: int) -> Tuple[str, str]:
        if name in self.vars:
            return self.vars[name]
        ptr = f"%var.{name}.{len(self.vars)}"
        self.allocas.append(f"  {ptr} = alloca {ty}")
        self.vars[name] = (ptr, ty)
        return ptr, ty

    def coerce(self, val: str, src_ty: str, dst_ty: str, lineno: int) -> str:
        if src_ty == dst_ty:
            return val
        tmp = self.next_tmp("cast")
        if src_ty == "i1" and dst_ty == "i64":
            self.emit(f"{tmp} = zext i1 {val} to i64")
            return tmp
        if src_ty == "i64" and dst_ty == "i1":
            self.emit(f"{tmp} = icmp ne i64 {val}, 0")
            return tmp
        if src_ty == "i64" and dst_ty == "double":
            self.emit(f"{tmp} = sitofp i64 {val} to double")
            return tmp
        if src_ty == "double" and dst_ty == "i64":
            self.emit(f"{tmp} = fptosi double {val} to i64")
            return tmp
        if src_ty == "i1" and dst_ty == "double":
            ext = self.next_tmp("z")
            self.emit(f"{ext} = zext i1 {val} to i64")
            self.emit(f"{tmp} = sitofp i64 {ext} to double")
            return tmp
        if src_ty == "double" and dst_ty == "i1":
            self.emit(f"{tmp} = fcmp one double {val}, 0.0")
            return tmp
        raise CompileError(f"Cannot convert {src_ty} to {dst_ty}.", lineno)

    def build(self, body: List[ast.stmt]) -> str:
        param_str = ", ".join(f"{ty} %arg.{pname}" for pname, ty in self.params)
        init_stores: List[str] = []
        for pname, ty in self.params:
            ptr, _ = self.ensure_var(pname, ty, 0)
            init_stores.append(f"  store {ty} %arg.{pname}, ptr {ptr}")

        for stmt in body:
            if not self.terminated:
                self.emit_stmt(stmt)

        if not self.terminated:
            if self.ret_type == "double":
                self.emit("ret double 0.0")
            elif self.ret_type == "i1":
                self.emit("ret i1 false")
            else:
                self.emit("ret i64 0")

        out = [f"define dso_local {self.ret_type} @{self.name}({param_str}) {{", "entry:"]
        out.extend(self.allocas)
        out.extend(init_stores)
        out.extend(self.lines)
        out.append("}")
        return "\n".join(out)

    def emit_stmt(self, stmt: ast.stmt) -> None:
        if isinstance(stmt, ast.Pass):
            return

        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
            # Ignore module/function docstrings
            return

        if isinstance(stmt, ast.Return):
            if stmt.value is None:
                default = "0.0" if self.ret_type == "double" else ("false" if self.ret_type == "i1" else "0")
                self.emit(f"ret {self.ret_type} {default}")
            else:
                val, ty = self.emit_expr(stmt.value)
                val = self.coerce(val, ty, self.ret_type, stmt.lineno)
                self.emit(f"ret {self.ret_type} {val}")
            self.terminated = True
            return

        if isinstance(stmt, ast.AnnAssign):
            if not isinstance(stmt.target, ast.Name):
                raise CompileError("Only simple variable targets are supported.", stmt.lineno)
            ty = map_type(stmt.annotation, self.warnings, stmt.lineno, f"variable '{stmt.target.id}'")
            ptr, _ = self.ensure_var(stmt.target.id, ty, stmt.lineno)
            if stmt.value is not None:
                val, vty = self.emit_expr(stmt.value)
                val = self.coerce(val, vty, ty, stmt.lineno)
                self.emit(f"store {ty} {val}, ptr {ptr}")
            return

        if isinstance(stmt, ast.Assign):
            if len(stmt.targets) != 1 or not isinstance(stmt.targets[0], ast.Name):
                raise CompileError("Only single simple variable assignment is supported.", stmt.lineno)
            name = stmt.targets[0].id
            val, vty = self.emit_expr(stmt.value)
            ptr, ty = self.ensure_var(name, vty, stmt.lineno)
            val = self.coerce(val, vty, ty, stmt.lineno)
            self.emit(f"store {ty} {val}, ptr {ptr}")
            return

        if isinstance(stmt, ast.AugAssign):
            if not isinstance(stmt.target, ast.Name):
                raise CompileError("Only simple variable augmented assignment is supported.", stmt.lineno)
            name = stmt.target.id
            if name not in self.vars:
                raise CompileError(f"Variable '{name}' referenced before assignment.", stmt.lineno)
            ptr, ty = self.vars[name]
            cur = self.next_tmp("ld")
            self.emit(f"{cur} = load {ty}, ptr {ptr}")
            rhs, rty = self.emit_expr(stmt.value)
            res, res_ty = self.emit_binop(stmt.op, cur, ty, rhs, rty, stmt.lineno)
            res = self.coerce(res, res_ty, ty, stmt.lineno)
            self.emit(f"store {ty} {res}, ptr {ptr}")
            return

        if isinstance(stmt, ast.If):
            cond_val, cond_ty = self.emit_expr(stmt.test)
            cond = self.coerce(cond_val, cond_ty, "i1", stmt.lineno)
            then_lbl = self.next_lbl("if.then")
            else_lbl = self.next_lbl("if.else")
            end_lbl = self.next_lbl("if.end")

            self.emit(f"br i1 {cond}, label %{then_lbl}, label %{else_lbl if stmt.orelse else end_lbl}")
            self.label(then_lbl)
            for s in stmt.body:
                if not self.terminated:
                    self.emit_stmt(s)
            if not self.terminated:
                self.emit(f"br label %{end_lbl}")

            if stmt.orelse:
                self.label(else_lbl)
                for s in stmt.orelse:
                    if not self.terminated:
                        self.emit_stmt(s)
                if not self.terminated:
                    self.emit(f"br label %{end_lbl}")

            self.label(end_lbl)
            return

        if isinstance(stmt, ast.While):
            cond_lbl = self.next_lbl("while.cond")
            body_lbl = self.next_lbl("while.body")
            end_lbl = self.next_lbl("while.end")

            self.emit(f"br label %{cond_lbl}")
            self.label(cond_lbl)
            cv, cty = self.emit_expr(stmt.test)
            cond = self.coerce(cv, cty, "i1", stmt.lineno)
            self.emit(f"br i1 {cond}, label %{body_lbl}, label %{end_lbl}")

            self.label(body_lbl)
            for s in stmt.body:
                if not self.terminated:
                    self.emit_stmt(s)
            if not self.terminated:
                self.emit(f"br label %{cond_lbl}")

            self.label(end_lbl)
            return

        if isinstance(stmt, ast.For):
            if not isinstance(stmt.target, ast.Name):
                raise CompileError("Only 'for i in range(...)' with a single variable is supported.", stmt.lineno)
            if not (isinstance(stmt.iter, ast.Call) and isinstance(stmt.iter.func, ast.Name) and stmt.iter.func.id == "range"):
                raise CompileError("Only 'for i in range(...)' loops are supported in the static subset.", stmt.lineno)
            rargs = stmt.iter.args
            if len(rargs) == 1:
                start_v, step_v = "0", "1"
                stop_raw, stop_ty = self.emit_expr(rargs[0])
                stop_v = self.coerce(stop_raw, stop_ty, "i64", stmt.lineno)
            elif len(rargs) == 2:
                s_raw, s_ty = self.emit_expr(rargs[0])
                start_v = self.coerce(s_raw, s_ty, "i64", stmt.lineno)
                stop_raw, stop_ty = self.emit_expr(rargs[1])
                stop_v = self.coerce(stop_raw, stop_ty, "i64", stmt.lineno)
                step_v = "1"
            elif len(rargs) == 3:
                s_raw, s_ty = self.emit_expr(rargs[0])
                start_v = self.coerce(s_raw, s_ty, "i64", stmt.lineno)
                stop_raw, stop_ty = self.emit_expr(rargs[1])
                stop_v = self.coerce(stop_raw, stop_ty, "i64", stmt.lineno)
                st_raw, st_ty = self.emit_expr(rargs[2])
                step_v = self.coerce(st_raw, st_ty, "i64", stmt.lineno)
            else:
                raise CompileError("range() expects 1 to 3 arguments.", stmt.lineno)

            ptr, _ = self.ensure_var(stmt.target.id, "i64", stmt.lineno)
            self.emit(f"store i64 {start_v}, ptr {ptr}")

            cond_lbl = self.next_lbl("for.cond")
            body_lbl = self.next_lbl("for.body")
            inc_lbl = self.next_lbl("for.inc")
            end_lbl = self.next_lbl("for.end")

            self.emit(f"br label %{cond_lbl}")
            self.label(cond_lbl)
            cur = self.next_tmp("idx")
            self.emit(f"{cur} = load i64, ptr {ptr}")
            cmp_t = self.next_tmp("cmp")
            self.emit(f"{cmp_t} = icmp slt i64 {cur}, {stop_v}")
            self.emit(f"br i1 {cmp_t}, label %{body_lbl}, label %{end_lbl}")

            self.label(body_lbl)
            for s in stmt.body:
                if not self.terminated:
                    self.emit_stmt(s)
            if not self.terminated:
                self.emit(f"br label %{inc_lbl}")

            self.label(inc_lbl)
            cur2 = self.next_tmp("idx")
            self.emit(f"{cur2} = load i64, ptr {ptr}")
            nxt = self.next_tmp("nxt")
            self.emit(f"{nxt} = add i64 {cur2}, {step_v}")
            self.emit(f"store i64 {nxt}, ptr {ptr}")
            self.emit(f"br label %{cond_lbl}")

            self.label(end_lbl)
            return

        if isinstance(stmt, ast.Expr):
            self.emit_expr(stmt.value)
            return

        raise CompileError(f"Unsupported statement type: {type(stmt).__name__}.", stmt.lineno)

    def emit_expr(self, expr: ast.expr) -> Tuple[str, str]:
        if isinstance(expr, ast.Constant):
            if isinstance(expr.value, bool):
                return ("true" if expr.value else "false", "i1")
            if isinstance(expr.value, int):
                return (str(expr.value), "i64")
            if isinstance(expr.value, float):
                return (repr(expr.value), "double")
            raise CompileError(f"Unsupported constant type: {type(expr.value).__name__}.", expr.lineno)

        if isinstance(expr, ast.Name):
            if expr.id not in self.vars:
                raise CompileError(f"Undefined variable '{expr.id}'.", expr.lineno)
            ptr, ty = self.vars[expr.id]
            tmp = self.next_tmp("ld")
            self.emit(f"{tmp} = load {ty}, ptr {ptr}")
            return tmp, ty

        if isinstance(expr, ast.UnaryOp):
            val, ty = self.emit_expr(expr.operand)
            if isinstance(expr.op, ast.UAdd):
                return val, ty
            if isinstance(expr.op, ast.USub):
                tmp = self.next_tmp("neg")
                if ty == "double":
                    self.emit(f"{tmp} = fneg double {val}")
                    return tmp, "double"
                v64 = self.coerce(val, ty, "i64", expr.lineno)
                self.emit(f"{tmp} = sub i64 0, {v64}")
                return tmp, "i64"
            if isinstance(expr.op, ast.Invert):
                v64 = self.coerce(val, ty, "i64", expr.lineno)
                tmp = self.next_tmp("inv")
                self.emit(f"{tmp} = xor i64 {v64}, -1")
                return tmp, "i64"
            if isinstance(expr.op, ast.Not):
                b = self.coerce(val, ty, "i1", expr.lineno)
                tmp = self.next_tmp("not")
                self.emit(f"{tmp} = xor i1 {b}, true")
                return tmp, "i1"
            raise CompileError(f"Unsupported unary op: {type(expr.op).__name__}.", expr.lineno)

        if isinstance(expr, ast.BinOp):
            lv, lty = self.emit_expr(expr.left)
            rv, rty = self.emit_expr(expr.right)
            return self.emit_binop(expr.op, lv, lty, rv, rty, expr.lineno)

        if isinstance(expr, ast.BoolOp):
            acc, acc_ty = self.emit_expr(expr.values[0])
            acc = self.coerce(acc, acc_ty, "i1", expr.lineno)
            for v in expr.values[1:]:
                rv, rty = self.emit_expr(v)
                rb = self.coerce(rv, rty, "i1", expr.lineno)
                tmp = self.next_tmp("bool")
                op = "and" if isinstance(expr.op, ast.And) else "or"
                self.emit(f"{tmp} = {op} i1 {acc}, {rb}")
                acc = tmp
            return acc, "i1"

        if isinstance(expr, ast.Compare):
            if len(expr.ops) != 1 or len(expr.comparators) != 1:
                raise CompileError("Chained comparisons are not supported yet.", expr.lineno)
            lv, lty = self.emit_expr(expr.left)
            rv, rty = self.emit_expr(expr.comparators[0])
            is_fp = lty == "double" or rty == "double"
            common = "double" if is_fp else "i64"
            lc = self.coerce(lv, lty, common, expr.lineno)
            rc = self.coerce(rv, rty, common, expr.lineno)
            op = expr.ops[0]
            tmp = self.next_tmp("cmp")
            if is_fp:
                fmap = {ast.Eq: "oeq", ast.NotEq: "one", ast.Lt: "olt", ast.LtE: "ole", ast.Gt: "ogt", ast.GtE: "oge"}
                pred = fmap.get(type(op))
                if not pred:
                    raise CompileError(f"Unsupported float comparison: {type(op).__name__}.", expr.lineno)
                self.emit(f"{tmp} = fcmp {pred} double {lc}, {rc}")
            else:
                imap = {ast.Eq: "eq", ast.NotEq: "ne", ast.Lt: "slt", ast.LtE: "sle", ast.Gt: "sgt", ast.GtE: "sge"}
                pred = imap.get(type(op))
                if not pred:
                    raise CompileError(f"Unsupported int comparison: {type(op).__name__}.", expr.lineno)
                self.emit(f"{tmp} = icmp {pred} i64 {lc}, {rc}")
            return tmp, "i1"

        if isinstance(expr, ast.IfExp):
            cv, cty = self.emit_expr(expr.test)
            cond = self.coerce(cv, cty, "i1", expr.lineno)
            tv, tty = self.emit_expr(expr.body)
            fv, fty = self.emit_expr(expr.orelse)
            common = "double" if (tty == "double" or fty == "double") else ("i1" if (tty == "i1" and fty == "i1") else "i64")
            tv = self.coerce(tv, tty, common, expr.lineno)
            fv = self.coerce(fv, fty, common, expr.lineno)
            tmp = self.next_tmp("sel")
            self.emit(f"{tmp} = select i1 {cond}, {common} {tv}, {common} {fv}")
            return tmp, common

        if isinstance(expr, ast.Call):
            if not isinstance(expr.func, ast.Name):
                raise CompileError("Only direct function calls are supported.", expr.lineno)
            fname = expr.func.id
            if fname not in self.fn_sigs:
                raise CompileError(f"Unknown function '{fname}' (only module-local typed functions allowed).", expr.lineno)
            ret_ty, arg_tys = self.fn_sigs[fname]
            if len(expr.args) != len(arg_tys):
                raise CompileError(f"Function '{fname}' expects {len(arg_tys)} args, got {len(expr.args)}.", expr.lineno)
            call_args = []
            for a, expected_ty in zip(expr.args, arg_tys):
                av, aty = self.emit_expr(a)
                av = self.coerce(av, aty, expected_ty, expr.lineno)
                call_args.append(f"{expected_ty} {av}")
            tmp = self.next_tmp("call")
            self.emit(f"{tmp} = call {ret_ty} @{fname}({', '.join(call_args)})")
            return tmp, ret_ty

        raise CompileError(f"Unsupported expression type: {type(expr).__name__}.", expr.lineno)

    def emit_binop(self, op: ast.operator, lv: str, lty: str, rv: str, rty: str, lineno: int) -> Tuple[str, str]:
        is_fp = isinstance(op, ast.Div) or lty == "double" or rty == "double"
        if is_fp:
            lc = self.coerce(lv, lty, "double", lineno)
            rc = self.coerce(rv, rty, "double", lineno)
            fops = {ast.Add: "fadd", ast.Sub: "fsub", ast.Mult: "fmul", ast.Div: "fdiv", ast.Mod: "frem"}
            mnem = fops.get(type(op))
            if not mnem:
                raise CompileError(f"Unsupported float operator: {type(op).__name__}.", lineno)
            tmp = self.next_tmp("fp")
            self.emit(f"{tmp} = {mnem} double {lc}, {rc}")
            return tmp, "double"

        lc = self.coerce(lv, lty, "i64", lineno)
        rc = self.coerce(rv, rty, "i64", lineno)
        iops = {
            ast.Add: "add",
            ast.Sub: "sub",
            ast.Mult: "mul",
            ast.FloorDiv: "sdiv",
            ast.Mod: "srem",
            ast.BitAnd: "and",
            ast.BitOr: "or",
            ast.BitXor: "xor",
            ast.LShift: "shl",
            ast.RShift: "ashr",
        }
        mnem = iops.get(type(op))
        if not mnem:
            raise CompileError(f"Unsupported integer operator: {type(op).__name__}.", lineno)
        tmp = self.next_tmp("op")
        self.emit(f"{tmp} = {mnem} i64 {lc}, {rc}")
        return tmp, "i64"


def compile_python_to_ll(source: str, module_name: str, triple: str) -> Tuple[str, List[str]]:
    try:
        tree = ast.parse(source, filename=module_name)
    except SyntaxError as exc:
        raise CompileError(f"Python syntax error: {exc.msg}", exc.lineno or 0) from exc

    warnings: List[str] = []
    funcs: List[ast.FunctionDef] = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef):
            funcs.append(node)
        elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
            continue
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            raise CompileError("Imports are not supported in the safe static Python-to-LLVM subset (no code execution).", node.lineno)
        else:
            raise CompileError(f"Top-level '{type(node).__name__}' is not supported; define typed functions only.", node.lineno)

    if not funcs:
        raise CompileError("No function definitions found in Python source.")

    fn_sigs: Dict[str, Tuple[str, List[str]]] = {}
    fn_params: Dict[str, List[Tuple[str, str]]] = {}

    for fn in funcs:
        if fn.args.vararg or fn.args.kwarg or fn.args.kwonlyargs:
            raise CompileError(f"Function '{fn.name}' uses unsupported varargs/kwargs.", fn.lineno)
        params: List[Tuple[str, str]] = []
        for arg in fn.args.args:
            ty = map_type(arg.annotation, warnings, fn.lineno, f"parameter '{arg.arg}'")
            params.append((arg.arg, ty))
        ret_ty = map_type(fn.returns, warnings, fn.lineno, f"return value of '{fn.name}'")
        fn_sigs[fn.name] = (ret_ty, [t for _, t in params])
        fn_params[fn.name] = params

    header = [
        f"; ModuleID = '{module_name}'",
        f'source_filename = "{module_name}"',
        f'target triple = "{triple}"',
        "; Compiled statically from Python typed AST subset (NO user code executed)",
        "",
    ]

    ir_blocks: List[str] = []
    for fn in funcs:
        emitter = FunctionEmitter(
            name=fn.name,
            ret_type=fn_sigs[fn.name][0],
            params=fn_params[fn.name],
            fn_sigs=fn_sigs,
            warnings=warnings,
        )
        ir_blocks.append(emitter.build(fn.body))

    return "\n".join(header) + "\n\n".join(ir_blocks) + "\n", warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="Safe static Python AST to LLVM IR compiler")
    parser.add_argument("input", help="Path to .py file")
    parser.add_argument("-o", "--output", required=True, help="Output .ll file path")
    parser.add_argument("--triple", default="x86_64-unknown-linux-gnu", help="Target triple")
    args = parser.parse_args()

    src_path = Path(args.input)
    source = src_path.read_text(encoding="utf-8-sig")
    try:
        ir, warnings = compile_python_to_ll(source, src_path.name, args.triple)
    except CompileError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    for w in warnings:
        print(f"warning: {w}", file=sys.stderr)

    Path(args.output).write_text(ir, encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
