// Curated coding challenges seeded per topic category.
// Each challenge has: title, description, starterCode per language,
// testCases (input/expected), difficulty, and hints.

export const CHALLENGE_BANK = {
  javascript: [
    {
      id: 'js-flatten',
      title: 'Flatten Nested Array',
      difficulty: 'medium',
      description: `Write a function \`flatten(arr)\` that takes a nested array of any depth and returns a flat array.

**Example:**
\`\`\`
flatten([1, [2, [3, [4]], 5]]) // → [1, 2, 3, 4, 5]
flatten([1, 2, 3])             // → [1, 2, 3]
flatten([[1, 2], [3, 4]])      // → [1, 2, 3, 4]
\`\`\`

Do not use \`Array.prototype.flat()\`.`,
      starterCode: {
        javascript: `function flatten(arr) {
  // Your solution here
}

module.exports = flatten;`,
      },
      testCases: [
        { input: '[1, [2, [3, [4]], 5]]', expected: '[1,2,3,4,5]', stdin: 'flatten([1, [2, [3, [4]], 5]])' },
        { input: '[1, 2, 3]', expected: '[1,2,3]', stdin: 'flatten([1, 2, 3])' },
        { input: '[[1, 2], [3, 4]]', expected: '[1,2,3,4]', stdin: 'flatten([[1, 2], [3, 4]])' },
        { input: '[]', expected: '[]', stdin: 'flatten([])' },
      ],
      runnerCode: {
        javascript: (solution, input) => `
${solution}
const result = flatten(${input});
console.log(JSON.stringify(result));`,
      },
      hints: ['Think recursively', 'Check if each element is an array with Array.isArray()'],
      timeLimit: 20 * 60, // 20 minutes
    },
    {
      id: 'js-debounce',
      title: 'Implement Debounce',
      difficulty: 'medium',
      description: `Implement a \`debounce(fn, delay)\` function that delays invoking \`fn\` until after \`delay\` ms have elapsed since the last call.

**Example:**
\`\`\`
const log = debounce((x) => console.log(x), 300);
log('a'); log('b'); log('c');
// Only logs 'c' after 300ms of silence
\`\`\``,
      starterCode: {
        javascript: `function debounce(fn, delay) {
  // Your solution here
}

module.exports = debounce;`,
      },
      testCases: [
        { input: 'basic', expected: 'called once', stdin: '' },
      ],
      hints: ['Use setTimeout and clearTimeout', 'Store the timer ID in closure'],
      timeLimit: 20 * 60,
    },
  ],

  python: [
    {
      id: 'py-two-sum',
      title: 'Two Sum',
      difficulty: 'easy',
      description: `Given an array of integers \`nums\` and an integer \`target\`, return the indices of two numbers that add up to the target.

You may assume exactly one solution exists. You cannot use the same element twice.

**Example:**
\`\`\`
two_sum([2, 7, 11, 15], 9)  # → [0, 1]
two_sum([3, 2, 4], 6)       # → [1, 2]
two_sum([3, 3], 6)          # → [0, 1]
\`\`\``,
      starterCode: {
        python: `def two_sum(nums, target):
    # Your solution here
    pass`,
      },
      testCases: [
        { input: '[2,7,11,15], 9', expected: '[0, 1]', stdin: '2 7 11 15\n9' },
        { input: '[3,2,4], 6', expected: '[1, 2]', stdin: '3 2 4\n6' },
        { input: '[3,3], 6', expected: '[0, 1]', stdin: '3 3\n6' },
      ],
      runnerCode: {
        python: (solution, input) => `
${solution}
import sys
lines = sys.stdin.read().strip().split('\\n')
nums = list(map(int, lines[0].split()))
target = int(lines[1])
print(two_sum(nums, target))`,
      },
      hints: ['A hash map gives O(n) time', 'Store complement → index as you iterate'],
      timeLimit: 15 * 60,
    },
    {
      id: 'py-valid-parens',
      title: 'Valid Parentheses',
      difficulty: 'easy',
      description: `Given a string containing only \`(\`, \`)\`, \`{\`, \`}\`, \`[\`, \`]\`, determine if the input is valid.

A string is valid if:
- Open brackets are closed by the same type
- Open brackets are closed in the correct order

**Example:**
\`\`\`
is_valid("()")      # True
is_valid("()[]{}")  # True
is_valid("(]")      # False
is_valid("([)]")    # False
is_valid("{[]}")    # True
\`\`\``,
      starterCode: {
        python: `def is_valid(s):
    # Your solution here
    pass`,
      },
      testCases: [
        { input: '"()"', expected: 'True', stdin: '()' },
        { input: '"()[]{}"', expected: 'True', stdin: '()[]{}' },
        { input: '"(]"', expected: 'False', stdin: '(]' },
        { input: '"{[]}"', expected: 'True', stdin: '{[]}' },
      ],
      runnerCode: {
        python: (solution, input) => `
${solution}
import sys
s = sys.stdin.read().strip()
print(is_valid(s))`,
      },
      hints: ['Use a stack', 'Push opening brackets, pop and check on closing'],
      timeLimit: 15 * 60,
    },
    {
      id: 'py-fizzbuzz',
      title: 'FizzBuzz',
      difficulty: 'easy',
      description: `Write a function \`fizzbuzz(n)\` that returns a list of strings from 1 to n where:
- Multiples of 3 → "Fizz"
- Multiples of 5 → "Buzz"
- Multiples of both → "FizzBuzz"
- Otherwise → the number as a string

**Example:**
\`\`\`
fizzbuzz(15) → ["1","2","Fizz","4","Buzz","Fizz","7","8","Fizz","Buzz","11","Fizz","13","14","FizzBuzz"]
\`\`\``,
      starterCode: {
        python: `def fizzbuzz(n):
    # Your solution here
    pass`,
      },
      testCases: [
        { input: '5', expected: '["1", "2", "Fizz", "4", "Buzz"]', stdin: '5' },
        { input: '15', expected: '["1","2","Fizz","4","Buzz","Fizz","7","8","Fizz","Buzz","11","Fizz","13","14","FizzBuzz"]', stdin: '15' },
      ],
      runnerCode: {
        python: (solution, input) => `
${solution}
import sys
n = int(sys.stdin.read().strip())
print(fizzbuzz(n))`,
      },
      hints: ['Check divisibility by 15 first'],
      timeLimit: 10 * 60,
    },
  ],

  sql: [
    {
      id: 'sql-top-salaries',
      title: 'Top 3 Salaries per Department',
      difficulty: 'hard',
      description: `You have two tables:

**Employee(id, name, salary, departmentId)**
**Department(id, name)**

Write a SQL query to find the top 3 unique salaries in each department.

Output columns: Department, Employee, Salary
Order by Department ASC, Salary DESC.`,
      starterCode: {
        sql: `-- Write your SQL query here
SELECT
    d.name AS Department,
    e.name AS Employee,
    e.salary AS Salary
FROM Employee e
JOIN Department d ON e.departmentId = d.id
WHERE ...`,
      },
      testCases: [
        { input: 'see schema', expected: 'ranked results', stdin: '' },
      ],
      hints: ['Use DENSE_RANK() window function', 'Wrap in a subquery filtering rank <= 3'],
      timeLimit: 25 * 60,
    },
  ],

  general: [
    {
      id: 'gen-reverse-string',
      title: 'Reverse Words in String',
      difficulty: 'easy',
      description: `Given a string, reverse the order of words (not individual characters).

**Example:**
\`\`\`
reverseWords("the sky is blue")   → "blue is sky the"
reverseWords("  hello world  ")   → "world hello"
reverseWords("a good   example")  → "example good a"
\`\`\`

Words are separated by spaces. Remove extra whitespace from output.`,
      starterCode: {
        javascript: `function reverseWords(s) {
  // Your solution here
}
module.exports = reverseWords;`,
        python: `def reverse_words(s):
    # Your solution here
    pass`,
      },
      testCases: [
        { input: '"the sky is blue"', expected: 'blue is sky the', stdin: 'the sky is blue' },
        { input: '"  hello world  "', expected: 'world hello', stdin: '  hello world  ' },
        { input: '"a good   example"', expected: 'example good a', stdin: 'a good   example' },
      ],
      runnerCode: {
        python: (solution, input) => `
${solution}
import sys
s = sys.stdin.read()
print(reverse_words(s))`,
        javascript: (solution, input) => `
${solution}
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
let lines = [];
rl.on('line', l => lines.push(l));
rl.on('close', () => console.log(reverseWords(lines.join('\\n'))));`,
      },
      hints: ['Split on whitespace, filter empty strings, reverse, join'],
      timeLimit: 10 * 60,
    },
  ],
};

// Get challenges for a given topic name
export function getChallengesForTopic(topicName) {
  const name = topicName.toLowerCase();
  if (name.includes('javascript') || name.includes('js') || name.includes('node')) {
    return CHALLENGE_BANK.javascript;
  }
  if (name.includes('python')) return CHALLENGE_BANK.python;
  if (name.includes('sql')) return CHALLENGE_BANK.sql;
  return CHALLENGE_BANK.general;
}

// Pick N challenges for a code-challenge topic
export function selectChallenges(topicName, count = 3) {
  const pool = getChallengesForTopic(topicName);
  return pool.slice(0, count);
}
