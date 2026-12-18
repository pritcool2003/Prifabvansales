'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ArrowLeft, Save, Settings, Plus } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from 'sonner';

export default function AddProductPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<any[]>([]);
  const [showCodeSettings, setShowCodeSettings] = useState(false);
  const [codeGenerationMode, setCodeGenerationMode] = useState<'auto' | 'manual'>('auto');

  const [formData, setFormData] = useState({
    // Basic Information
    itemCode: '',
    name: '',
    description: '',
    imageUrl: '',

    // Classification
    categoryId: '',
    brandId: '',
    itemGroup: '',
    itemLob: '',

    // Identification
    barcode: '',
    sku: '',
    erpCode: '',
    hsn: '',

    // Pricing
    price: '0',
    cost: '0',

    // Physical Properties
    weight: '',
    volume: '',
    shelfLife: '',

    // Stock
    stockQuantity: '0',
    minStockLevel: '0',

    // Flags
    isPromotional: false,
    isTaxApplicable: true,
    hasExcise: false,
    isNewLaunch: false,

    // Tax
    vatPercentage: '5',

    // Salesman Supervisor Category
    supervisorCategory: '',
  });

  useEffect(() => {
    fetchCategories();
    if (codeGenerationMode === 'auto') {
      generateItemCode();
    }
  }, []);

  const fetchCategories = async () => {
    try {
      const data = await apiClient.getCategories();
      setCategories(data);
    } catch (error) {
      console.error('Error fetching categories:', error);
    }
  };

  const generateItemCode = async () => {
    try {
      // Generate item code similar to customer code
      const code = `ITEM-${Date.now().toString().slice(-8)}`;
      handleChange('itemCode', code);
    } catch (error) {
      console.error('Failed to generate item code:', error);
    }
  };

  const handleChange = (field: string, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      await apiClient.createProduct({
        ...formData,
        price: parseFloat(formData.price) || 0,
        cost: parseFloat(formData.cost) || 0,
        weight: formData.weight ? parseFloat(formData.weight) : null,
        volume: formData.volume ? parseFloat(formData.volume) : null,
        shelfLife: formData.shelfLife ? parseInt(formData.shelfLife) : null,
        stockQuantity: parseInt(formData.stockQuantity) || 0,
        minStockLevel: parseInt(formData.minStockLevel) || 0,
        vatPercentage: parseFloat(formData.vatPercentage) || 5,
      });

      toast.success('Item created successfully');
      router.push('/dashboard/products');
    } catch (error: any) {
      toast.error(error.message || 'Failed to create item');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Add Item</h1>
          <p className="text-muted-foreground mt-1">Create a new product/item</p>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <Tabs defaultValue="item" className="space-y-6">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="item">Item</TabsTrigger>
            <TabsTrigger value="uom">UOM</TabsTrigger>
            <TabsTrigger value="catalog">Product Catalog</TabsTrigger>
          </TabsList>

          {/* Item Tab */}
          <TabsContent value="item">
            <Card>
              <CardHeader>
                <CardTitle>Item Information</CardTitle>
                <CardDescription>Basic item details and properties</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Item Code */}
                  <div className="space-y-2">
                    <Label htmlFor="itemCode">Item Code *</Label>
                    <div className="flex gap-2">
                      <Input
                        id="itemCode"
                        value={formData.itemCode}
                        onChange={(e) => handleChange('itemCode', e.target.value)}
                        required
                        disabled={codeGenerationMode === 'auto'}
                        placeholder={codeGenerationMode === 'auto' ? 'Auto-generated' : 'Enter item code'}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() => setShowCodeSettings(true)}
                        title="Item Code Settings"
                      >
                        <Settings className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {/* Item Image */}
                  <div className="space-y-2">
                    <Label htmlFor="imageUrl">Item Image</Label>
                    <Input
                      id="imageUrl"
                      type="file"
                      accept="image/*"
                    />
                  </div>

                  {/* Item Name */}
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="name">Item Name *</Label>
                    <Input
                      id="name"
                      value={formData.name}
                      onChange={(e) => handleChange('name', e.target.value)}
                      required
                    />
                  </div>

                  {/* Item Description */}
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="description">Item Description</Label>
                    <Textarea
                      id="description"
                      value={formData.description}
                      onChange={(e) => handleChange('description', e.target.value)}
                      rows={3}
                    />
                  </div>

                  {/* Item LOB */}
                  <div className="space-y-2">
                    <Label htmlFor="itemLob">Item Lob</Label>
                    <Select value={formData.itemLob} onValueChange={(value) => handleChange('itemLob', value)}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select Options" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="FMCG">FMCG</SelectItem>
                        <SelectItem value="Food & Beverage">Food & Beverage</SelectItem>
                        <SelectItem value="Personal Care">Personal Care</SelectItem>
                        <SelectItem value="Home Care">Home Care</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Category */}
                  <div className="space-y-2">
                    <Label htmlFor="categoryId">Category *</Label>
                    <Select value={formData.categoryId} onValueChange={(value) => handleChange('categoryId', value)}>
                      <SelectTrigger>
                        <SelectValue placeholder="Search a Category" />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map((cat) => (
                          <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Brand */}
                  <div className="space-y-2">
                    <Label htmlFor="brandId">Brand *</Label>
                    <Input
                      id="brandId"
                      placeholder="Search a Brand"
                      value={formData.brandId}
                      onChange={(e) => handleChange('brandId', e.target.value)}
                    />
                  </div>

                  {/* Item Group */}
                  <div className="space-y-2">
                    <Label htmlFor="itemGroup">Item Group *</Label>
                    <Input
                      id="itemGroup"
                      value={formData.itemGroup}
                      onChange={(e) => handleChange('itemGroup', e.target.value)}
                    />
                  </div>

                  {/* Item Barcode */}
                  <div className="space-y-2">
                    <Label htmlFor="barcode">Item Barcode</Label>
                    <Input
                      id="barcode"
                      value={formData.barcode}
                      onChange={(e) => handleChange('barcode', e.target.value)}
                    />
                  </div>

                  {/* Item Weight */}
                  <div className="space-y-2">
                    <Label htmlFor="weight">Item Weight (KG)</Label>
                    <Input
                      id="weight"
                      type="number"
                      step="0.001"
                      value={formData.weight}
                      onChange={(e) => handleChange('weight', e.target.value)}
                    />
                  </div>

                  {/* Shelf Life */}
                  <div className="space-y-2">
                    <Label htmlFor="shelfLife">Item Shelf Life (Days)</Label>
                    <Input
                      id="shelfLife"
                      type="number"
                      value={formData.shelfLife}
                      onChange={(e) => handleChange('shelfLife', e.target.value)}
                    />
                  </div>

                  {/* Volume */}
                  <div className="space-y-2">
                    <Label htmlFor="volume">Volume (ltr)</Label>
                    <Input
                      id="volume"
                      type="number"
                      step="0.001"
                      value={formData.volume}
                      onChange={(e) => handleChange('volume', e.target.value)}
                    />
                  </div>

                  {/* ERP Code */}
                  <div className="space-y-2">
                    <Label htmlFor="erpCode">ERP Code</Label>
                    <Input
                      id="erpCode"
                      value={formData.erpCode}
                      onChange={(e) => handleChange('erpCode', e.target.value)}
                    />
                  </div>

                  {/* Salesman Supervisor Category */}
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="supervisorCategory">Salesman Supervisor Category</Label>
                    <Select value={formData.supervisorCategory} onValueChange={(value) => handleChange('supervisorCategory', value)}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select a Salesman Supervisor" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Category A">Category A</SelectItem>
                        <SelectItem value="Category B">Category B</SelectItem>
                        <SelectItem value="Category C">Category C</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Is Promotional */}
                  <div className="space-y-2">
                    <Label>Is Promotional *</Label>
                    <div className="flex gap-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="promotionalYes"
                          name="isPromotional"
                          checked={formData.isPromotional === true}
                          onChange={() => handleChange('isPromotional', true)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="promotionalYes" className="font-normal cursor-pointer">Yes</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="promotionalNo"
                          name="isPromotional"
                          checked={formData.isPromotional === false}
                          onChange={() => handleChange('isPromotional', false)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="promotionalNo" className="font-normal cursor-pointer">No</Label>
                      </div>
                    </div>
                  </div>

                  {/* Is Tax Applicable */}
                  <div className="space-y-2">
                    <Label>Is Tax Applicable</Label>
                    <div className="flex gap-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="taxYes"
                          name="isTaxApplicable"
                          checked={formData.isTaxApplicable === true}
                          onChange={() => handleChange('isTaxApplicable', true)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="taxYes" className="font-normal cursor-pointer">Yes</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="taxNo"
                          name="isTaxApplicable"
                          checked={formData.isTaxApplicable === false}
                          onChange={() => handleChange('isTaxApplicable', false)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="taxNo" className="font-normal cursor-pointer">No</Label>
                      </div>
                    </div>
                  </div>

                  {/* Excise */}
                  <div className="space-y-2">
                    <Label>Excise</Label>
                    <div className="flex gap-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="exciseYes"
                          name="hasExcise"
                          checked={formData.hasExcise === true}
                          onChange={() => handleChange('hasExcise', true)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="exciseYes" className="font-normal cursor-pointer">Yes</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="exciseNo"
                          name="hasExcise"
                          checked={formData.hasExcise === false}
                          onChange={() => handleChange('hasExcise', false)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="exciseNo" className="font-normal cursor-pointer">No</Label>
                      </div>
                    </div>
                  </div>

                  {/* VAT Percentage */}
                  <div className="space-y-2">
                    <Label htmlFor="vatPercentage">Vat Percentage</Label>
                    <Input
                      id="vatPercentage"
                      type="number"
                      step="0.01"
                      value={formData.vatPercentage}
                      onChange={(e) => handleChange('vatPercentage', e.target.value)}
                    />
                  </div>

                  {/* New Launch */}
                  <div className="space-y-2">
                    <Label className="flex items-center space-x-2">
                      <Switch
                        checked={formData.isNewLaunch}
                        onCheckedChange={(checked) => handleChange('isNewLaunch', checked)}
                      />
                      <span>New Launch</span>
                    </Label>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* UOM Tab */}
          <TabsContent value="uom">
            <Card>
              <CardHeader>
                <CardTitle>Unit of Measure (UOM)</CardTitle>
                <CardDescription>Define unit of measure and pricing settings</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* UOM */}
                  <div className="space-y-2">
                    <Label htmlFor="uom">UOM *</Label>
                    <Select>
                      <SelectTrigger>
                        <SelectValue placeholder="Select UOM" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PCS">PCS (Pieces)</SelectItem>
                        <SelectItem value="BOX">BOX</SelectItem>
                        <SelectItem value="CARTON">CARTON</SelectItem>
                        <SelectItem value="KG">KG (Kilogram)</SelectItem>
                        <SelectItem value="LTR">LTR (Liter)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* UOM Type */}
                  <div className="space-y-2">
                    <Label htmlFor="uomType">UOM Type</Label>
                    <Select>
                      <SelectTrigger>
                        <SelectValue placeholder="Select Type" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="BASE">Base Unit</SelectItem>
                        <SelectItem value="SELLING">Selling Unit</SelectItem>
                        <SelectItem value="PURCHASE">Purchase Unit</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* UPC */}
                  <div className="space-y-2">
                    <Label htmlFor="upc">UPC *</Label>
                    <Input
                      id="upc"
                      placeholder="Universal Product Code"
                    />
                  </div>

                  {/* Price */}
                  <div className="space-y-2">
                    <Label htmlFor="uomPrice">Price *</Label>
                    <Input
                      id="uomPrice"
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                    />
                  </div>

                  {/* UOM Barcode */}
                  <div className="space-y-2">
                    <Label htmlFor="uomBarcode">UOM Barcode</Label>
                    <Input
                      id="uomBarcode"
                      placeholder="UOM specific barcode"
                    />
                  </div>

                  {/* UOM Cost */}
                  <div className="space-y-2">
                    <Label htmlFor="uomCost">UOM Cost</Label>
                    <Input
                      id="uomCost"
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                    />
                  </div>

                  {/* Is stock keeping unit */}
                  <div className="space-y-2">
                    <Label>Is stock keeping unit ?</Label>
                    <div className="flex gap-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="stockKeepingYes"
                          name="isStockKeeping"
                          className="w-4 h-4"
                        />
                        <Label htmlFor="stockKeepingYes" className="font-normal cursor-pointer">Yes</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="stockKeepingNo"
                          name="isStockKeeping"
                          defaultChecked
                          className="w-4 h-4"
                        />
                        <Label htmlFor="stockKeepingNo" className="font-normal cursor-pointer">No</Label>
                      </div>
                    </div>
                  </div>

                  {/* Enable For */}
                  <div className="space-y-2">
                    <Label>Enable For :</Label>
                    <div className="flex gap-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          id="enableSale"
                          className="w-4 h-4"
                        />
                        <Label htmlFor="enableSale" className="font-normal cursor-pointer">Sale</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          id="enableReturn"
                          className="w-4 h-4"
                        />
                        <Label htmlFor="enableReturn" className="font-normal cursor-pointer">Return</Label>
                      </div>
                    </div>
                  </div>

                  {/* Purchase Price */}
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="purchasePrice">Purchase Price</Label>
                    <Input
                      id="purchasePrice"
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div className="pt-4">
                  <Button type="button" variant="outline" size="sm">
                    <Plus className="h-4 w-4 mr-2" />
                    Add UOM
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Product Catalog Tab */}
          <TabsContent value="catalog">
            <Card>
              <CardHeader>
                <CardTitle>Product Catalog</CardTitle>
                <CardDescription>Catalog and pricing information</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="price">Selling Price</Label>
                    <Input
                      id="price"
                      type="number"
                      step="0.01"
                      value={formData.price}
                      onChange={(e) => handleChange('price', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="cost">Cost Price</Label>
                    <Input
                      id="cost"
                      type="number"
                      step="0.01"
                      value={formData.cost}
                      onChange={(e) => handleChange('cost', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="stockQuantity">Stock Quantity</Label>
                    <Input
                      id="stockQuantity"
                      type="number"
                      value={formData.stockQuantity}
                      onChange={(e) => handleChange('stockQuantity', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="minStockLevel">Minimum Stock Level</Label>
                    <Input
                      id="minStockLevel"
                      type="number"
                      value={formData.minStockLevel}
                      onChange={(e) => handleChange('minStockLevel', e.target.value)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <div className="flex gap-4 pt-6">
          <Button type="submit" disabled={loading}>
            <Save className="h-4 w-4 mr-2" />
            {loading ? 'Saving...' : 'Save'}
          </Button>
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
        </div>
      </form>

      {/* Item Code Settings Dialog */}
      <Dialog open={showCodeSettings} onOpenChange={setShowCodeSettings}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Item Code</DialogTitle>
            <DialogDescription>
              Your Item Code number are set an auto generate mode to save your time. Are you sure about changing this setting?
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="flex items-center space-x-2">
              <input
                type="radio"
                id="autoGenerate"
                name="codeMode"
                value="auto"
                checked={codeGenerationMode === 'auto'}
                onChange={() => setCodeGenerationMode('auto')}
                className="w-4 h-4"
              />
              <Label htmlFor="autoGenerate" className="font-normal cursor-pointer">
                Continue auto-generating Item Code
              </Label>
            </div>

            <div className="flex items-center space-x-2">
              <input
                type="radio"
                id="manualGenerate"
                name="codeMode"
                value="manual"
                checked={codeGenerationMode === 'manual'}
                onChange={() => setCodeGenerationMode('manual')}
                className="w-4 h-4"
              />
              <Label htmlFor="manualGenerate" className="font-normal cursor-pointer">
                I will add them manually each time
              </Label>
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCodeSettings(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                setShowCodeSettings(false);
                if (codeGenerationMode === 'auto') {
                  generateItemCode();
                  toast.success('Item code will be auto-generated');
                } else {
                  handleChange('itemCode', '');
                  toast.success('You can now enter item code manually');
                }
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}