import type { RecipeCatalog } from './recipeService';
export function searchRecipes(catalog: RecipeCatalog, query: string, filter: 'all' | 'favorite' | 'archived' = 'all') {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return catalog.recipes.filter(recipe => filter === 'archived' ? recipe.archived : !recipe.archived && (filter !== 'favorite' || recipe.favorite)).filter(recipe => {
    const version = catalog.versions.find(item => item.id === recipe.currentVersionId);
    const sources = catalog.sources.filter(source => version?.sourceIds.includes(source.id));
    const content = [recipe.name, ...(version?.ingredients.map(item => item.name) ?? []), ...(version?.tags ?? []), ...sources.flatMap(source => [source.author, source.url ?? ''])].join(' ').toLocaleLowerCase();
    return terms.every(term => content.includes(term));
  }).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
