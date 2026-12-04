import type { CodeLanguage } from '../../electron/channels';

export interface LanguageFixture {
  language: CodeLanguage;
  before: string;
  after: string;
}

/**
 * One before/after pair per supported language. Each pair must contain at least
 * one real symbol change so the language grammar and extraction rules are
 * exercised end-to-end.
 */
export const LANGUAGE_FIXTURES: LanguageFixture[] = [
  {
    language: 'javascript',
    before: `export function greet(name) {
  return \`hello \${name}\`;
}

export function removed(x) {
  return x + 1;
}

export function changed(a) {
  return a * 2;
}
`,
    after: `export function greet(name) {
  return \`hi \${name}\`;
}

export function changed(a) {
  return a * 3;
}

export function added(value) {
  return value;
}
`,
  },
  {
    language: 'typescript',
    before: `interface User {
  id: string;
  name: string;
}

class Account {
  balance: number = 0;
  deposit(amount: number): void {
    this.balance += amount;
  }
}

function total(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

type Status = 'active' | 'inactive';
`,
    after: `interface User {
  id: string;
  name: string;
  email: string;
}

class Account {
  balance: number = 0;
  deposit(amount: number, note?: string): void {
    this.balance += amount;
  }
  withdraw(amount: number): void {
    this.balance -= amount;
  }
}

function total(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) + 1;
}

enum Status {
  Active,
  Inactive,
}
`,
  },
  {
    language: 'tsx',
    before: `export function Label({ text }: { text: string }) {
  return <span>{text}</span>;
}
`,
    after: `export function Label({ text }: { text: string }) {
  return <strong className="label">{text}</strong>;
}

export function Badge({ text }: { text: string }) {
  return <em>{text}</em>;
}
`,
  },
  {
    language: 'python',
    before: `def greet(name):
    return f"hello {name}"


def removed(x):
    return x + 1


class Worker:
    def run(self):
        return 1
`,
    after: `def greet(name):
    return f"hi {name}"


class Worker:
    def run(self):
        return 2

    def stop(self):
        return 0
`,
  },
  {
    language: 'php',
    before: `<?php
function greet(string $name): string {
    return "hello " . $name;
}

class Worker {
    public function run(): int {
        return 1;
    }
}
`,
    after: `<?php
function greet(string $name): string {
    return "hi " . $name;
}

class Worker {
    public function run(): int {
        return 2;
    }

    public function stop(): int {
        return 0;
    }
}
`,
  },
  {
    language: 'java',
    before: `package demo;

public class Service {
  public int run(int value) {
    return value + 1;
  }
}
`,
    after: `package demo;

public class Service {
  public int run(int value) {
    return value + 2;
  }

  public int stop() {
    return 0;
  }
}
`,
  },
  {
    language: 'csharp',
    before: `using System;

namespace Demo {
  public class Service {
    public int Run(int value) {
      return value + 1;
    }
  }
}
`,
    after: `using System;
using System.Linq;

namespace Demo {
  public class Service {
    public int Run(int value) {
      return value + 2;
    }

    public int Stop() {
      return 0;
    }
  }
}
`,
  },
  {
    language: 'go',
    before: `package demo

func Greet(name string) string {
	return "hello " + name
}

type Worker struct {
	ID int
}

func (w Worker) Run() int {
	return 1
}
`,
    after: `package demo

func Greet(name string) string {
	return "hi " + name
}

type Worker struct {
	ID int
}

func (w Worker) Run() int {
	return 2
}

func (w Worker) Stop() int {
	return 0
}
`,
  },
  {
    language: 'rust',
    before: `pub fn greet(name: &str) -> String {
    format!("hello {}", name)
}

pub struct Worker {
    id: i32,
}

impl Worker {
    pub fn run(&self) -> i32 {
        1
    }
}
`,
    after: `pub fn greet(name: &str) -> String {
    format!("hi {}", name)
}

pub struct Worker {
    id: i32,
}

impl Worker {
    pub fn run(&self) -> i32 {
        2
    }

    pub fn stop(&self) -> i32 {
        0
    }
}
`,
  },
];
