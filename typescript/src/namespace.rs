//! Oxc lowers a namespace to an IIFE but keeps a local copy of each
//! exported variable. TypeScript instead reads and writes the property,
//! including from later declarations of the same namespace.
use std::collections::{HashMap, HashSet};

use oxc_allocator::Allocator;
use oxc_ast::{ast::*, builder::AstBuilder};
use oxc_ast_visit::{VisitMut, walk_mut};
use oxc_semantic::{ScopeFlags, ScopeId, Scoping, SymbolId};

#[derive(Default)]
pub struct Namespaces<'a> {
    blocks: HashMap<ScopeId, SymbolId>,
    children: HashMap<(SymbolId, Ident<'a>), SymbolId>,
    exports: HashMap<(SymbolId, Ident<'a>), SymbolId>,
    variables: HashSet<SymbolId>,
}

impl<'a> Namespaces<'a> {
    pub fn collect(program: &Program<'a>) -> Self {
        let mut namespaces = Self::default();
        namespaces.statements(&program.body, None);
        namespaces
    }

    fn statements(&mut self, body: &[Statement<'a>], owner: Option<SymbolId>) {
        for stmt in body {
            match stmt {
                Statement::TSNamespaceDeclaration(ns) => self.namespace(ns, None),
                Statement::ExportDeclaration(export) if !export.declaration.declare() => {
                    match (&export.declaration, owner) {
                        (Declaration::TSNamespaceDeclaration(ns), _) => self.namespace(ns, owner),
                        (Declaration::VariableDeclaration(vars), Some(owner)) => {
                            for var in &vars.declarations {
                                for id in var.id.get_binding_identifiers() {
                                    self.exports.insert((owner, id.name), id.symbol_id());
                                    self.variables.insert(id.symbol_id());
                                }
                            }
                        }
                        (decl, Some(owner)) => {
                            if let Some(id) = decl.id() {
                                self.exports.insert((owner, id.name), id.symbol_id());
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }

    fn namespace(&mut self, ns: &TSNamespaceDeclaration<'a>, parent: Option<SymbolId>) {
        if ns.declare {
            return;
        }
        let symbol = ns.id.symbol_id();
        // Dotted namespaces implicitly export their child. Across separate
        // parent blocks Oxc assigns different symbols to the same child.
        let group = if let Some(parent) = parent {
            let key = (parent, ns.id.name);
            self.exports.insert(key, symbol);
            *self.children.entry(key).or_insert(symbol)
        } else {
            symbol
        };
        self.blocks.insert(ns.scope_id(), group);
        match &ns.body {
            TSNamespaceDeclarationBody::TSModuleBlock(b) => self.statements(&b.body, Some(group)),
            TSNamespaceDeclarationBody::TSNamespaceDeclaration(c) => self.namespace(c, Some(group)),
        }
    }

    pub fn rewrite(self, arena: &'a Allocator, program: &mut Program<'a>, scopes: &Scoping) {
        if !self.exports.is_empty() {
            Rewrite {
                ast: AstBuilder::from_program(arena, program),
                scopes,
                params: HashMap::new(),
                namespaces: self,
            }
            .visit_program(program);
        }
    }
}

struct Rewrite<'a, 's> {
    ast: AstBuilder<'a>,
    scopes: &'s Scoping,
    params: HashMap<ScopeId, Ident<'a>>,
    namespaces: Namespaces<'a>,
}

impl<'a> Rewrite<'a, '_> {
    fn member(&self, id: &IdentifierReference<'a>) -> Option<MemberExpression<'a>> {
        // Do not redirect Oxc's synthesized export initializers.
        if id.span.is_empty() {
            return None;
        }
        let reference = self.scopes.get_reference(id.reference_id.get()?);
        for scope in self.scopes.scope_ancestors(reference.scope_id()) {
            if let Some(symbol) = self.scopes.get_binding(scope, id.name)
                && self.scopes.symbol_flags(symbol).is_value()
            {
                // A real lexical declaration takes precedence over exports
                // from any other block, including an outer namespace.
                if !self.namespaces.variables.contains(&symbol) {
                    return None;
                }
            } else if !self
                .namespaces
                .blocks
                .get(&scope)
                .and_then(|&group| self.namespaces.exports.get(&(group, id.name)))
                .is_some_and(|&symbol| self.scopes.symbol_flags(symbol).is_value())
            {
                continue;
            }
            return Some(MemberExpression::new_static_member_expression(
                id.span,
                Expression::new_identifier(id.span, *self.params.get(&scope)?, &self.ast),
                IdentifierName::new(id.span, id.name, &self.ast),
                false,
                &self.ast,
            ));
        }
        None
    }
}

impl<'a> VisitMut<'a> for Rewrite<'a, '_> {
    fn visit_function(&mut self, f: &mut Function<'a>, flags: ScopeFlags) {
        // Oxc reuses the original namespace scope for its wrapper function.
        // Use its generated parameter so shadowing the namespace is safe.
        if let Some(scope) = f.scope_id.get()
            && self.namespaces.blocks.contains_key(&scope)
            && let Some(param) = f.params.items.first()
            && let Some(name) = param.pattern.get_identifier_name()
        {
            self.params.insert(scope, name);
        }
        walk_mut::walk_function(self, f, flags);
    }

    fn visit_expression(&mut self, expr: &mut Expression<'a>) {
        if let Expression::Identifier(id) = expr
            && let Some(member) = self.member(id)
        {
            *expr = member.into();
        } else {
            walk_mut::walk_expression(self, expr);
        }
    }

    fn visit_simple_assignment_target(&mut self, target: &mut SimpleAssignmentTarget<'a>) {
        if let SimpleAssignmentTarget::AssignmentTargetIdentifier(id) = target
            && let Some(member) = self.member(id)
        {
            *target = member.into();
        } else {
            walk_mut::walk_simple_assignment_target(self, target);
        }
    }

    fn visit_assignment_target_property(&mut self, prop: &mut AssignmentTargetProperty<'a>) {
        // Shorthand destructuring needs a separate key: ({ x: _N.x } = obj).
        if let AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(p) = prop
            && let Some(member) = self.member(&p.binding)
        {
            let key = PropertyKey::new_static_identifier(p.span, p.binding.name, &self.ast);
            let target = match p.init.take() {
                None => member.into(),
                Some(init) => AssignmentTargetMaybeDefault::new_assignment_target_with_default(
                    p.span,
                    member.into(),
                    init,
                    &self.ast,
                ),
            };
            *prop = AssignmentTargetProperty::new_assignment_target_property_property(
                p.span, key, target, &self.ast,
            );
        }
        walk_mut::walk_assignment_target_property(self, prop);
    }
}
