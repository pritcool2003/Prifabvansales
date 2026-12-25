'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ArrowLeft, Save, Upload, Settings } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { toast } from '@/lib/toast';

export default function AddCustomerPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [showCodeSettings, setShowCodeSettings] = useState(false);
  const [codeGenerationMode, setCodeGenerationMode] = useState<'auto' | 'manual'>('auto');
  const [formData, setFormData] = useState({
    // Basic Information
    customerCode: '',
    firstName: '',
    lastName: '',
    name: '',
    email: '',
    phone: '',
    profileImageUrl: '',

    // Address Information
    officeAddress: '',
    homeAddress: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'UAE',
    region: '',
    emirate: 'Dubai',

    // Location
    latitude: '',
    longitude: '',

    // Business Information
    erpCode: '',
    customerGroup: '',
    customerCategory: '',
    customerType: 'Centralized',
    grandChannel: '',
    parentChannel: '',
    salesOrganization: '',
    lobCompany: '', // For LOB type customers

    // Tax & Financial
    trn: '',
    trnName: '',
    vatTreatment: 'Registered',
    withVat: true,
    rebate: '0',
    creditLimit: '0',
    creditDays: '30',

    // Partner Functions
    shipToParty: '',
    soldToParty: '',
    payer: '',
    billToParty: '',

    // Status & Dates
    expiryDate: '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      await apiClient.createCustomer({
        ...formData,
        creditLimit: parseFloat(formData.creditLimit) || 0,
        rebate: parseFloat(formData.rebate) || 0,
        creditDays: Number.isFinite(parseInt(formData.creditDays, 10)) ? Math.max(0, parseInt(formData.creditDays, 10)) : 30,
        latitude: formData.latitude ? parseFloat(formData.latitude) : null,
        longitude: formData.longitude ? parseFloat(formData.longitude) : null,
        expiryDate: formData.expiryDate || null,
      });
      toast.success('Customer created successfully');
      router.push('/dashboard/customers');
    } catch (error: any) {
      toast.error(error.message || 'Failed to create customer');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (field: string, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  // Auto-generate customer code on mount if in auto mode
  useState(() => {
    if (codeGenerationMode === 'auto') {
      apiClient.generateCustomerCode()
        .then((data: any) => {
          handleChange('customerCode', data.customerCode);
        })
        .catch((error) => {
          console.error('Failed to generate customer code:', error);
        });
    }
  });

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-3xl font-bold text-foreground">Add Customer</h1>
          <p className="text-muted-foreground mt-1">Create a new customer record</p>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <Tabs defaultValue="basic" className="space-y-6">
          <TabsList className="grid w-full grid-cols-5">
            <TabsTrigger value="basic">Basic Info</TabsTrigger>
            <TabsTrigger value="address">Address</TabsTrigger>
            <TabsTrigger value="business">Business</TabsTrigger>
            <TabsTrigger value="financial">Financial</TabsTrigger>
            <TabsTrigger value="partner">Partner Functions</TabsTrigger>
          </TabsList>

          {/* Basic Information */}
          <TabsContent value="basic">
            <Card>
              <CardHeader>
                <CardTitle>Basic Information</CardTitle>
                <CardDescription>Customer personal and contact details</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="customerCode">Customer Code *</Label>
                    <div className="flex gap-2">
                      <Input
                        id="customerCode"
                        value={formData.customerCode}
                        onChange={(e) => handleChange('customerCode', e.target.value)}
                        required
                        disabled={codeGenerationMode === 'auto'}
                        placeholder={codeGenerationMode === 'auto' ? 'Auto-generated' : 'Enter customer code'}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() => setShowCodeSettings(true)}
                        title="Customer Code Settings"
                      >
                        <Settings className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="profileImageUrl">Profile Image</Label>
                    <div className="flex gap-2">
                      <Input
                        id="profileImageUrl"
                        type="file"
                        accept="image/*"
                        className="flex-1"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="firstName">First Name *</Label>
                    <Input
                      id="firstName"
                      value={formData.firstName}
                      onChange={(e) => handleChange('firstName', e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="lastName">Last Name</Label>
                    <Input
                      id="lastName"
                      value={formData.lastName}
                      onChange={(e) => handleChange('lastName', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="name">Company Name *</Label>
                    <Input
                      id="name"
                      value={formData.name}
                      onChange={(e) => handleChange('name', e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">Email *</Label>
                    <Input
                      id="email"
                      type="email"
                      value={formData.email}
                      onChange={(e) => handleChange('email', e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="phone">Phone Number</Label>
                    <Input
                      id="phone"
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => handleChange('phone', e.target.value)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Address Information */}
          <TabsContent value="address">
            <Card>
              <CardHeader>
                <CardTitle>Address Information</CardTitle>
                <CardDescription>Customer location and address details</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="officeAddress">Office Address *</Label>
                    <Input
                      id="officeAddress"
                      value={formData.officeAddress}
                      onChange={(e) => handleChange('officeAddress', e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="homeAddress">Home Address</Label>
                    <Input
                      id="homeAddress"
                      value={formData.homeAddress}
                      onChange={(e) => handleChange('homeAddress', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="state">State</Label>
                    <Input
                      id="state"
                      value={formData.state}
                      onChange={(e) => handleChange('state', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="city">City</Label>
                    <Input
                      id="city"
                      value={formData.city}
                      onChange={(e) => handleChange('city', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="postalCode">Zipcode</Label>
                    <Input
                      id="postalCode"
                      value={formData.postalCode}
                      onChange={(e) => handleChange('postalCode', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="country">Country *</Label>
                    <Select value={formData.country} onValueChange={(value) => handleChange('country', value)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="UAE">UAE</SelectItem>
                        <SelectItem value="Saudi Arabia">Saudi Arabia</SelectItem>
                        <SelectItem value="Qatar">Qatar</SelectItem>
                        <SelectItem value="Kuwait">Kuwait</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="region">Region *</Label>
                    <Input
                      id="region"
                      value={formData.region}
                      onChange={(e) => handleChange('region', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="emirate">Emirate</Label>
                    <Select value={formData.emirate} onValueChange={(value) => handleChange('emirate', value)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Dubai">Dubai</SelectItem>
                        <SelectItem value="Abu Dhabi">Abu Dhabi</SelectItem>
                        <SelectItem value="Sharjah">Sharjah</SelectItem>
                        <SelectItem value="Ajman">Ajman</SelectItem>
                        <SelectItem value="Ras Al Khaimah">Ras Al Khaimah</SelectItem>
                        <SelectItem value="Fujairah">Fujairah</SelectItem>
                        <SelectItem value="Umm Al Quwain">Umm Al Quwain</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="latitude">Latitude</Label>
                    <Input
                      id="latitude"
                      type="number"
                      step="0.000001"
                      value={formData.latitude}
                      onChange={(e) => handleChange('latitude', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="longitude">Longitude</Label>
                    <Input
                      id="longitude"
                      type="number"
                      step="0.000001"
                      value={formData.longitude}
                      onChange={(e) => handleChange('longitude', e.target.value)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Business Information */}
          <TabsContent value="business">
            <Card>
              <CardHeader>
                <CardTitle>Business Information</CardTitle>
                <CardDescription>Customer business classification and organization</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="erpCode">ERP Code</Label>
                    <Input
                      id="erpCode"
                      value={formData.erpCode}
                      onChange={(e) => handleChange('erpCode', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="customerGroup">Customer Group</Label>
                    <Input
                      id="customerGroup"
                      value={formData.customerGroup}
                      onChange={(e) => handleChange('customerGroup', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <Label>Customer Type *</Label>
                    <div className="flex gap-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="centralized"
                          name="customerType"
                          value="Centralized"
                          checked={formData.customerType === 'Centralized'}
                          onChange={(e) => handleChange('customerType', e.target.value)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="centralized" className="font-normal cursor-pointer">
                          Centralized
                        </Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          id="lob"
                          name="customerType"
                          value="LOB"
                          checked={formData.customerType === 'LOB'}
                          onChange={(e) => handleChange('customerType', e.target.value)}
                          className="w-4 h-4"
                        />
                        <Label htmlFor="lob" className="font-normal cursor-pointer">
                          LOB
                        </Label>
                      </div>
                    </div>
                  </div>

                  {/* Conditional fields based on customer type */}
                  {formData.customerType === 'Centralized' ? (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="grandChannel">Grand Channel *</Label>
                        <Input
                          id="grandChannel"
                          placeholder="Search a Customer Category"
                          value={formData.grandChannel}
                          onChange={(e) => handleChange('grandChannel', e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="customerCategory">Customer Type *</Label>
                        <Input
                          id="customerCategory"
                          value={formData.customerCategory}
                          onChange={(e) => handleChange('customerCategory', e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="parentChannel">Parent Channel *</Label>
                        <Input
                          id="parentChannel"
                          placeholder="Search a channel"
                          value={formData.parentChannel}
                          onChange={(e) => handleChange('parentChannel', e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="salesOrganization">Sales Organisation *</Label>
                        <Input
                          id="salesOrganization"
                          placeholder="Search a Sales Organisation"
                          value={formData.salesOrganization}
                          onChange={(e) => handleChange('salesOrganization', e.target.value)}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="space-y-2 md:col-span-2">
                      <Label htmlFor="lobCompany">LOB *</Label>
                      <Select value={formData.lobCompany} onValueChange={(value) => handleChange('lobCompany', value)}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select LOB Company" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ANARCO TRADING LLC">ANARCO TRADING LLC</SelectItem>
                          <SelectItem value="Admirals Trading LLC UAE">Admirals Trading LLC UAE</SelectItem>
                          <SelectItem value="Al Khaleej Sugar LLC">Al Khaleej Sugar LLC</SelectItem>
                          <SelectItem value="Emirates Sugar LLC">Emirates Sugar LLC</SelectItem>
                          <SelectItem value="Gulf Foods Industries LLC">Gulf Foods Industries LLC</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Financial Information */}
          <TabsContent value="financial">
            <Card>
              <CardHeader>
                <CardTitle>Tax & Financial Information</CardTitle>
                <CardDescription>Tax registration and credit terms</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="trn">TRN No</Label>
                    <Input
                      id="trn"
                      value={formData.trn}
                      onChange={(e) => handleChange('trn', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="trnName">TRN Name</Label>
                    <Input
                      id="trnName"
                      value={formData.trnName}
                      onChange={(e) => handleChange('trnName', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="expiryDate">Expiry Date</Label>
                    <Input
                      id="expiryDate"
                      type="date"
                      value={formData.expiryDate}
                      onChange={(e) => handleChange('expiryDate', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="rebate">Rebate</Label>
                    <Input
                      id="rebate"
                      type="number"
                      step="0.01"
                      value={formData.rebate}
                      onChange={(e) => handleChange('rebate', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="withVat">VAT Treatment</Label>
                    <div className="flex items-center space-x-4 pt-2">
                      <div className="flex items-center space-x-2">
                        <Switch
                          id="withVat"
                          checked={formData.withVat}
                          onCheckedChange={(checked) => handleChange('withVat', checked)}
                        />
                        <Label htmlFor="withVat" className="font-normal">
                          {formData.withVat ? 'With VAT' : 'Without VAT'}
                        </Label>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="creditLimit">Credit Limit</Label>
                    <Input
                      id="creditLimit"
                      type="number"
                      step="0.01"
                      value={formData.creditLimit}
                      onChange={(e) => handleChange('creditLimit', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="creditDays">Credit Days</Label>
                    <Input
                      id="creditDays"
                      type="number"
                      value={formData.creditDays}
                      onChange={(e) => handleChange('creditDays', e.target.value)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Partner Functions */}
          <TabsContent value="partner">
            <Card>
              <CardHeader>
                <CardTitle>Partner Functions</CardTitle>
                <CardDescription>SAP partner function assignments</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="shipToParty">SHIP TO PARTY</Label>
                    <Input
                      id="shipToParty"
                      value={formData.shipToParty}
                      onChange={(e) => handleChange('shipToParty', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="soldToParty">SOLD TO PARTY</Label>
                    <Input
                      id="soldToParty"
                      value={formData.soldToParty}
                      onChange={(e) => handleChange('soldToParty', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="payer">PAYER</Label>
                    <Input
                      id="payer"
                      value={formData.payer}
                      onChange={(e) => handleChange('payer', e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="billToParty">BILL TO PARTY</Label>
                    <Input
                      id="billToParty"
                      value={formData.billToParty}
                      onChange={(e) => handleChange('billToParty', e.target.value)}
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
            {loading ? 'Creating...' : 'Create Customer'}
          </Button>
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
        </div>
      </form>

      {/* Customer Code Settings Dialog */}
      <Dialog open={showCodeSettings} onOpenChange={setShowCodeSettings}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Customer Code</DialogTitle>
            <DialogDescription>
              Your Customer Code number are set an auto generate mode to save your time. Are you sure about changing this setting?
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
                onChange={(e) => setCodeGenerationMode('auto')}
                className="w-4 h-4"
              />
              <Label htmlFor="autoGenerate" className="font-normal cursor-pointer">
                Continue auto-generating Customer Code
              </Label>
            </div>

            <div className="flex items-center space-x-2">
              <input
                type="radio"
                id="manualGenerate"
                name="codeMode"
                value="manual"
                checked={codeGenerationMode === 'manual'}
                onChange={(e) => setCodeGenerationMode('manual')}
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
              onClick={async () => {
                setShowCodeSettings(false);
                if (codeGenerationMode === 'auto') {
                  try {
                    const data = await apiClient.generateCustomerCode();
                    handleChange('customerCode', data.customerCode);
                    toast.success('Customer code auto-generated: ' + data.customerCode);
                  } catch (error) {
                    console.error('Failed to generate customer code:', error);
                    toast.error('Failed to generate customer code');
                  }
                } else {
                  handleChange('customerCode', '');
                  toast.success('You can now enter customer code manually');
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